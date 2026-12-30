// La única composición del previo (spec 012b, D1, D2, D12, P-6; plan, Contratos: Dominio): la usan el
// backend (previo y `POST`) y el worker, así que lo que se ve es lo que se genera y la huella lo verifica.
// Lee la entrada una sola vez a copias congeladas y sobre ellas prevalida, resume y arma el canon.
import { analizarCorrelatividad } from "../correlatividad/index";
import type { Faltante, Justificado } from "../correlatividad/index";
import { ivapCuadra } from "../dinero/ivap";
import { toleranciaIgv } from "../dinero/tasas-igv";
import { seleccionarFormato } from "../formatos/registro";
import type { RegistroFormatos } from "../formatos/registro";
import type { CabeceraTxt } from "../formatos/tipos";
import { fechaOpcional, tcConTresDecimales } from "../formatos/valores";
import { notasDeVentas } from "../notas-venta/index";
import { invalida, leerArreglo, leerCabecera, leerFilas, leerFilasVenta, leerObjeto } from "../prevalidacion/entrada";
import type { FilaCopia, FilaVentaCopia } from "../prevalidacion/entrada";
import type { ResultadoPrevalidacion } from "../prevalidacion/index";
import { prevalidarCopia } from "../prevalidacion/prevalidar";
import { mismoTc, resumirCopias, resumirCopiasVentas } from "../prevalidacion/resumen";
import type { ContextoReglas } from "../reglas/index";
import { descuentoSinIgv, esNotaAnterior } from "../ventas/igv";
import { canonDeCopias } from "./huella";
import type { ArchivoPreparado, AvisoArchivo, EntradaPrepararCompras, EntradaPrepararVentas, MotivoNoGenerable } from "./tipos";

const CLAVES = ["libro", "cabecera", "original", "vigente", "reglas", "saltos", "permitirProvisional", "registro"];
const REQUERIDAS = ["libro", "cabecera", "original", "vigente", "permitirProvisional"];

// ---------------------------------------------------------------- saltos de correlatividad (ventas, 013 D7)
/** Justificaciones leídas una vez; `desde` y `hasta` no enteros los descarta analizarCorrelatividad. */
function leerSaltos(o: unknown): Justificado[] {
  if (o === undefined) return [];
  return leerArreglo(o).map((j) => {
    if (typeof j !== "object" || j === null) invalida();
    const { tipo, serie, desde, hasta, comentario } = j as Record<string, unknown>;
    if (typeof tipo !== "string" || typeof serie !== "string") invalida();
    return { tipo, serie, desde, hasta, comentario: typeof comentario === "string" ? comentario : "" } as Justificado;
  });
}

function falta(serie: string, f: Faltante): string {
  return f.desde === f.hasta ? `Falta ${serie}-${f.desde}` : `Faltan ${serie}-${f.desde} a ${serie}-${f.hasta}`;
}

/**
 * Un aviso SALTO_CORRELATIVIDAD por hueco no justificado del todo (pendiente o parcial). Todas las filas
 * vigentes cuentan como presentes: también las agregadas y las excluidas. Nunca bloquea.
 */
function avisosDeSaltos(vigente: readonly FilaVentaCopia[], saltos: readonly Justificado[]): AvisoArchivo[] {
  const numeracion = vigente.map((f) => ({ tipo: f.comprobante.tipo, serie: f.comprobante.serie, numero: f.comprobante.numero }));
  const avisos: AvisoArchivo[] = [];
  for (const s of analizarCorrelatividad(numeracion, saltos).series) {
    for (const f of s.faltantes) {
      if (f.estado === "justificado") continue;
      avisos.push(Object.freeze({ codigo: "SALTO_CORRELATIVIDAD", filaId: null, explicacion: falta(s.serie, f) }));
    }
  }
  return avisos;
}

// ---------------------------------------------------------------- notas de una venta excluida (059a R-13)
/** Un aviso NOTA_DE_EXCLUIDA por nota vigente cuya venta está excluida, en el orden de las filas. Nunca bloquea. */
function avisosDeNotas(vigente: readonly FilaVentaCopia[]): AvisoArchivo[] {
  const porId = new Map(vigente.map((f) => [f.id, f]));
  const avisos: AvisoArchivo[] = [];
  for (const { notaId, ventaId } of notasDeVentas(vigente)) {
    const venta = porId.get(ventaId)!;
    if (venta.estado !== "excluida") continue;
    const { serie, numero } = venta.comprobante;
    // Una nota agregada a mano no se excluye: se quita.
    const revisa = porId.get(notaId)!.estado === "agregada" ? "Revisa si también la quitas." : "Revisa si también va excluida.";
    const explicacion = `Modifica a ${serie}-${numero}, que excluiste. ${revisa}`;
    avisos.push(Object.freeze({ codigo: "NOTA_DE_EXCLUIDA", filaId: notaId, explicacion }));
  }
  return avisos;
}

// ---------------------------------------------------------------- IVAP (060 R-4, P-5)
/** Un aviso IVAP_NO_CUADRA por venta no excluida cuyo IVAP no es el 4 % de su base, en el orden de las filas. Nunca bloquea. */
function avisosDeIvap(vigente: readonly FilaVentaCopia[]): AvisoArchivo[] {
  return vigente
    .filter((f) => f.estado !== "excluida" && !ivapCuadra(f.montos.baseIvap, f.montos.ivap, toleranciaIgv(f.montos.total.moneda, f)))
    .map(({ id, montos }) => {
      const explicacion = `El IVAP (${montos.ivap.toString()}) no es el 4 % de su base (${montos.baseIvap.toString()}).`;
      return Object.freeze({ codigo: "IVAP_NO_CUADRA", filaId: id, explicacion });
    });
}

// ---------------------------------------------------------------- descuento de base sin descuento de IGV (060 R-4, P-7)
const DESCUENTO_SIN_IGV = "Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.";

/** Un aviso DESCUENTO_SIN_IGV por venta no excluida, en el orden de las filas. Nunca bloquea. */
function avisosDeDescuento(vigente: readonly FilaVentaCopia[], periodo: string): AvisoArchivo[] {
  const notaAnterior = (f: FilaVentaCopia): boolean =>
    esNotaAnterior(f.comprobante.tipo, f.datosOficiales.modificado.fecha, periodo);
  return vigente
    .filter((f) => f.estado !== "excluida" && descuentoSinIgv(f.montos, notaAnterior(f)))
    .map(({ id }) => Object.freeze({ codigo: "DESCUENTO_SIN_IGV", filaId: id, explicacion: DESCUENTO_SIN_IGV }));
}

// ---------------------------------------------------------------- fecha y TC distintos de la propuesta (058b, P-2)
/** FECHA_CORREGIDA y TC_CORREGIDO por fila del SIRE no excluida, en el orden de las filas. Nunca bloquean. */
function avisosDeCorreccion(original: readonly FilaCopia[], vigente: readonly FilaCopia[]): AvisoArchivo[] {
  const porId = new Map(original.map((f) => [f.id, f]));
  const avisos: AvisoArchivo[] = [];
  for (const v of vigente) {
    const o = porId.get(v.id);
    if (o === undefined || v.estado === "excluida") continue;
    const avisar = (codigo: "FECHA_CORREGIDA" | "TC_CORREGIDO", explicacion: string): void => {
      avisos.push(Object.freeze({ codigo, filaId: v.id, explicacion }));
    };
    if (o.fechaEmision !== v.fechaEmision) {
      avisar("FECHA_CORREGIDA", `El SIRE propone ${fechaOpcional(o.fechaEmision)} y se enviará ${fechaOpcional(v.fechaEmision)}.`);
    }
    // Una vigente sin TC no se envía: ya es el error USD_SIN_TC.
    if (v.tipoCambio !== null && !mismoTc(o.tipoCambio, v.tipoCambio)) {
      const propone = o.tipoCambio === null ? "no trae tipo de cambio" : `propone el tipo de cambio ${tcConTresDecimales(o.tipoCambio)}`;
      avisar("TC_CORREGIDO", `El SIRE ${propone} y se enviará ${tcConTresDecimales(v.tipoCambio)}.`);
    }
  }
  return avisos;
}

// ---------------------------------------------------------------- composición
function generabilidad(
  resultado: ResultadoPrevalidacion,
  permitirProvisional: boolean,
): { generable: boolean; motivo: MotivoNoGenerable | null } {
  if (!resultado.apto) return { generable: false, motivo: "prevalidacion_fallida" };
  if (!resultado.formato.oficial && !permitirProvisional) return { generable: false, motivo: "formato_no_oficial" };
  return { generable: true, motivo: null };
}

/** Registro opcional (043): sin él, REGISTRO_FORMATOS; seleccionarFormato rechaza uno que no es un registro. */
function registroDe(v: Map<string, unknown>): RegistroFormatos | undefined {
  return v.get("registro") as RegistroFormatos | undefined;
}

const SIN_OPERACIONES = "Sin operaciones: se enviará un archivo vacío";

/**
 * 043 (R-3, D-7): con un formato que permite el archivo vacío, un periodo sin filas generables (sin filas, o todas excluidas) no es un
 * error: genera un TXT de 0 bytes y el previo lo advierte con este aviso, sin fila. Con el provisional lo sigue rechazando `prevalidar`.
 */
function avisoSinFilas(permiteVacio: boolean, estados: readonly { readonly estado: string }[]): AvisoArchivo[] {
  return permiteVacio && estados.every((f) => f.estado === "excluida")
    ? [Object.freeze({ codigo: "SIN_FILAS", filaId: null, explicacion: SIN_OPERACIONES })]
    : [];
}

function prepararCompras(
  cabecera: CabeceraTxt,
  v: Map<string, unknown>,
): Omit<ArchivoPreparado, "generable" | "motivo"> {
  const reglas = v.get("reglas");
  if (reglas === null) invalida();
  const original = leerFilas(v.get("original"));
  const vigente = leerFilas(v.get("vigente"));
  const formato = seleccionarFormato(cabecera.libro, cabecera.periodo, registroDe(v));
  const { resultado } = prevalidarCopia(vigente, cabecera, formato, reglas === undefined ? null : (reglas as ContextoReglas));
  const resumen = resumirCopias(original, vigente);
  // Las correcciones van antes que las reglas: el DTO del previo corta en 1.000 avisos.
  const avisos = [
    ...avisosDeCorreccion(original, vigente),
    ...resultado.avisos.map((a): AvisoArchivo => Object.freeze({ codigo: a.codigo, filaId: a.filaId, explicacion: a.explicacion })),
    ...avisoSinFilas(formato.permiteVacio, vigente),
  ];
  return { resultado, resumen, avisos, canon: canonDeCopias(cabecera, resultado.formato, original, vigente) };
}

function prepararVentas(
  cabecera: CabeceraTxt,
  v: Map<string, unknown>,
): Omit<ArchivoPreparado, "generable" | "motivo"> {
  const saltos = leerSaltos(v.get("saltos"));
  const original = leerFilasVenta(v.get("original"));
  const vigente = leerFilasVenta(v.get("vigente"));
  const formato = seleccionarFormato(cabecera.libro, cabecera.periodo, registroDe(v));
  const { resultado } = prevalidarCopia(vigente, cabecera, formato, null);
  const resumen = resumirCopiasVentas(original, vigente);
  // Los avisos de una fila van antes que los saltos: el DTO del previo corta en 1.000 avisos.
  const avisos = [
    ...avisosDeNotas(vigente),
    ...avisosDeIvap(vigente),
    ...avisosDeDescuento(vigente, cabecera.periodo),
    ...avisosDeSaltos(vigente, saltos),
    ...avisoSinFilas(formato.permiteVacio, vigente),
  ];
  return { resultado, resumen, avisos, canon: canonDeCopias(cabecera, resultado.formato, original, vigente) };
}

/**
 * Previo del periodo: `resultado` = prevalidar de la vigente, `resumen` = resumirCambios del libro,
 * `avisos` (FECHA_CORREGIDA y TC_CORREGIDO en compras, y R-ISC/R-NEW/R-GP con `reglas`; NOTA_DE_EXCLUIDA, IVAP_NO_CUADRA,
 * DESCUENTO_SIN_IGV y SALTO_CORRELATIVIDAD en ventas), `generable` (apto y formato oficial o
 * `permitirProvisional`), su `motivo` y el `canon` de la huella. `libro` debe ser el de la
 * cabecera y las filas, de ese libro; ventas no lleva `reglas` ni compras `saltos`. Forma imposible →
 * EntradaPrevalidacionInvalidaError. Pura; no muta la entrada.
 */
export function prepararArchivo(e: EntradaPrepararCompras | EntradaPrepararVentas): ArchivoPreparado {
  const v = leerObjeto(e, CLAVES, REQUERIDAS);
  const cabecera = leerCabecera(v.get("cabecera"));
  const permitirProvisional = v.get("permitirProvisional");
  if (v.get("libro") !== cabecera.libro || typeof permitirProvisional !== "boolean") invalida();
  // Ventas no lleva `reglas` (sin 011) y compras no lleva `saltos` (su correlatividad no se mira).
  if (v.has(cabecera.libro === "ventas" ? "reglas" : "saltos")) invalida();
  const parte = cabecera.libro === "ventas" ? prepararVentas(cabecera, v) : prepararCompras(cabecera, v);
  return Object.freeze({ ...parte, avisos: Object.freeze(parte.avisos), ...generabilidad(parte.resultado, permitirProvisional) });
}
