// Evaluación de reglas de una compra (spec 014, D-4, nota [014]). Adapta `evaluarReglas` de 011 a la forma que se guarda en
// `compra_hallazgo` (montos como cadenas) y que `packages/db` recibe inyectada como `Evaluar`. Es el ÚNICO lugar donde se
// convierte un `Hallazgo` a JSON: lo usan el persistidor de la descarga (worker) y las acciones del usuario (backend), así que
// ninguna versión nueva se re-evalúa con otra regla. Puro: sin IO.
//
// Una compra que las reglas no aceptan (p. ej. una DUA con número de 12 dígitos) NO tumba nada: la evaluación devuelve `[]` y la
// fila queda sin hallazgos (D-4). Nada de lo evaluado se registra: el error se descarta sin mensaje.
import type { ColumnaCompra, MontosComprobante } from "../comprobante/index";
import { DICCIONARIO_GLOSAS_BASE } from "../texto/index";
import { DineroError } from "../dinero/index";
import type { FechasTasa } from "../dinero/index";
import { ReglasError, cumpleModoEstandar } from "../reglas/index";
// Interno del paquete (como prevalidar): fuera de la superficie pública fijada por R2b-1.
import { crearEvaluadorReglas } from "../reglas/motor";
import type {
  CodigoReglaMotor,
  ContextoReglas,
  ConversionXml,
  DocProveedor,
  FilaEvaluable,
  Hallazgo,
  PerfilCliente,
  ResumenXml,
  Sugerencia,
} from "../reglas/index";
import type { ContextoGastos } from "../gastos/contexto";
import type { Senal } from "../gastos/puntaje";
import { aResumenXml } from "../ubl/index";
import type { DetalleXml } from "../ubl/index";
import { montosGuardados } from "./moneda-montos";
import type { MontosGuardados } from "./moneda-montos";

const TIPO_DOC = /^[0-9A-Z]$/;
const NUMERO_DOC = /^[0-9A-Z-]{1,15}$/;
const ESPACIOS = /\s/g;
const MINUSCULA_ASCII = /[a-z]/g;

/** Hallazgo tal como se guarda: sugerencia y lecturas con los montos como cadenas decimales. */
export interface HallazgoJson {
  readonly regla: string;
  readonly sugerencia: unknown;
  readonly lecturas: Record<string, string>;
  readonly requiereConfirmacion: boolean;
}

/** Origen del XML guardado (016, `documento_xml.origen`). */
export type OrigenXml = "simulado" | "real" | "subido";

/** XML vigente de la compra (016): el `detalle` jsonb guardado, opaco para `packages/db`. */
export interface XmlEvaluable {
  readonly origen: OrigenXml;
  readonly detalle: DetalleXml;
}

/** Opciones de la evaluación (016, P-4). */
export interface OpcionesEvaluar {
  /** `XML_SIMULADO_EN_REGLAS`: si el XML simulado entra en las reglas (por defecto no). */
  readonly xmlSimuladoEnReglas: boolean;
  /** Reglas apagadas por el estudio (021, RF-089). */
  readonly reglasApagadas?: readonly CodigoReglaMotor[];
  /** Proveedores con regla aprendida: cuentan como conocidos, no son R-NEW (021, D-7), y R-STD no los sugiere (025, D-8). */
  readonly proveedoresConRegla?: readonly { tipo: string; numero: string }[];
  /** Perfil fiscal del cliente (025, D-8, D-9): si cumple U-4, R-STD sugiere DNG. Sin él, sin R-STD. */
  readonly perfil?: PerfilCliente;
  /** Contexto de la R-GP completa (027, D-5); sin él, la R-GP de 011 (diccionario base, umbral 3). */
  readonly gastos?: ContextoGastos;
  /** Marca "emisor de ISC" del catálogo global (033, D-6). Sin marca = `[]`; las entradas fuera de gramática se omiten. */
  readonly proveedoresIsc?: readonly { tipo: string; numero: string }[];
  /** Marca "emisor de ICBPER" del catálogo global (033, D-6): el aviso de R-ICB sin XML. Sin marca = `[]`. */
  readonly proveedoresIcbper?: readonly { tipo: string; numero: string }[];
}

/** Lo que la evaluación necesita de una compra (estructural: `packages/db` no depende de este paquete). */
export interface CompraEvaluable extends MontosGuardados {
  readonly docTipo: string;
  readonly docNumero: string;
  readonly tipoDoc: string;
  readonly serie: string;
  readonly numero: string;
  /** Emisión AAAA-MM-DD, con el nombre de `CompraLeida`: decide las tasas de IGV (053, R-2). */
  readonly fecha: string;
  /** Spec 053 (R-3): documento modificado de una nota; sin fecha o «» = desconocida. */
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string } };
  readonly clasificada: boolean;
  /** Las 10 columnas y el total como cadenas decimales, en la moneda de `monedaDeMontos` (072). */
  readonly montos: Readonly<Record<ColumnaCompra | "total", string>>;
  /** XML vigente (016); sin él (`undefined` o `null`, como lo entrega `packages/db`), la evaluación de 014. */
  readonly xml?: XmlEvaluable | null;
}

const enMayusculas = (s: string): string => s.replace(MINUSCULA_ASCII, (c) => c.toUpperCase());

/**
 * Los proveedores del historial en la gramática de `DocProveedor`. `evaluarReglas` rechaza TODO el contexto si uno solo no la
 * cumple, así que uno fuera de gramática (guardado antes, con otro formato) se omite en vez de dejar a todo el periodo sin
 * hallazgos.
 */
export function proveedoresValidos(conocidos: readonly { tipo: string; numero: string }[]): DocProveedor[] {
  const vistos = new Set<string>();
  const salida: DocProveedor[] = [];
  for (const c of conocidos) {
    const numero = enMayusculas(c.numero.replace(ESPACIOS, ""));
    if (!TIPO_DOC.test(c.tipo) || !NUMERO_DOC.test(numero)) continue;
    const clave = `${c.tipo}:${numero}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    salida.push({ tipo: c.tipo, numero });
  }
  return salida;
}

/** 072: la conversión solo aparece si la hay; lo que sale de un XML sin convertir se guarda igual que antes. */
const conversionJson = (c: ConversionXml | undefined): { conversion?: Record<string, string> } =>
  c === undefined ? {} : { conversion: { cifra: c.cifra, dolares: c.dolares.toString(), tipoCambio: c.tipoCambio } };

function sugerenciaJson(s: Sugerencia | null): unknown {
  if (s === null) return null;
  switch (s.tipo) {
    case "mover":
      return { tipo: "mover", origen: s.origen, destino: s.destino, monto: s.monto.toString(), ...conversionJson(s.conversion) };
    case "separar":
      return {
        tipo: "separar",
        columnaBi: s.columnaBi,
        min: s.min.toString(),
        max: s.max.toString(),
        estimado: s.estimado.toString(),
        exacto: s.exacto === null ? null : s.exacto.toString(),
        ...conversionJson(s.conversion),
      };
    case "ajustar":
      return {
        tipo: "ajustar",
        valores: Object.fromEntries(Object.entries(s.valores).map(([k, v]) => [k, v.toString()])),
      };
    case "clasificar":
      return { tipo: "clasificar" };
    case "excluir":
      // 027: con puntaje y señales (copias planas); la forma de 011 (sin ellos) se guarda igual que antes.
      return s.puntaje === undefined || s.senales === undefined
        ? { tipo: "excluir", palabra: s.palabra, categoria: s.categoria }
        : { tipo: "excluir", palabra: s.palabra, categoria: s.categoria, puntaje: s.puntaje, senales: s.senales.map(senalJson) };
  }
}

function senalJson(s: Senal): Senal {
  return {
    codigo: s.codigo,
    puntos: s.puntos,
    ...(s.palabra === undefined ? {} : { palabra: s.palabra }),
    ...(s.categoria === undefined ? {} : { categoria: s.categoria }),
    ...(s.items === undefined ? {} : { items: { coinciden: s.items.coinciden, total: s.items.total } }),
  };
}

/** `Hallazgo` de 011 → la forma que guarda `compra_hallazgo`. */
export function hallazgoAJson(h: Hallazgo): HallazgoJson {
  return {
    regla: h.regla,
    sugerencia: sugerenciaJson(h.sugerencia),
    lecturas: Object.fromEntries(Object.entries(h.lecturas).map(([k, v]) => [k, v.toString()])),
    requiereConfirmacion: h.requiereConfirmacion,
  };
}

/**
 * Resumen del XML para las reglas (016, D-7, P-4): solo si el origen no es `simulado` o la bandera está activa. Un `detalle`
 * guardado con un monto ilegible se ignora (la fila se evalúa como sin XML) en vez de dejarla sin hallazgos; cualquier otro
 * error es un defecto de programa y se propaga.
 */
export function resumenXml(c: CompraEvaluable, opciones: Pick<OpcionesEvaluar, "xmlSimuladoEnReglas">): ResumenXml | null {
  const xml = c.xml;
  if (xml === undefined || xml === null) return null;
  if (xml.origen === "simulado" && !opciones.xmlSimuladoEnReglas) return null;
  try {
    return aResumenXml(xml.detalle);
  } catch (e) {
    if (e instanceof DineroError) return null;
    throw e;
  }
}

/** Fechas con que se eligen las tasas de IGV de la compra (053, R-2 y R-3). */
export function fechasDeCompra(c: Pick<CompraEvaluable, "tipoDoc" | "fecha" | "datosOficiales">): FechasTasa {
  return { tipo: c.tipoDoc, emision: c.fecha, modificado: c.datosOficiales?.modificado?.fecha };
}

/**
 * La compra como la reciben las reglas. La usan la evaluación y la aceptación: si difieren, `aplicarSugerencia` no reproduce el
 * hallazgo guardado.
 */
export function filaDeCompra(c: CompraEvaluable, montos: MontosComprobante, xml: ResumenXml | null): FilaEvaluable {
  const { emision, modificado } = fechasDeCompra(c);
  return {
    id: "fila",
    proveedor: { tipo: c.docTipo, numero: c.docNumero },
    comprobante: { tipo: c.tipoDoc, serie: c.serie, numero: c.numero },
    fechaEmision: emision,
    fechaModificado: modificado,
    montos,
    documento: { moneda: c.moneda, tipoCambio: c.tipoCambio },
    ...(xml === null ? {} : { xml }),
  };
}

/**
 * Evaluación de una compra por llamada sobre un único entorno (el historial de proveedores del cliente y el diccionario base).
 * Se guarda UN hallazgo por regla y versión (la tabla lo exige): si una regla marca varios destinos de la misma compra queda
 * el primero, en el orden del dominio (DG, DGNG, DNG). Un R-NEW resuelto (la fila ya está `clasificada`) no reaparece (D-4).
 * Con XML (016): la fila lleva `xml: aResumenXml(detalle)` si el origen no es `simulado` o `xmlSimuladoEnReglas` está activa;
 * un XML ajeno o en otra moneda que los montos no respalda nada (011 lo deja como aviso; 072: R-GP sí lee sus glosas si está en la
 * moneda del documento, y en dólares sobre montos en soles entra convertido con el TC de la fila, R-11). 021: `reglasApagadas` no se evalúan y
 * `proveedoresConRegla` cuentan como conocidos (sin R-NEW). 033: `proveedoresIsc` y `proveedoresIcbper` son las marcas del catálogo global (R-ISC marcado y el aviso de R-ICB). 025: con `perfil` que cumple U-4, R-STD sugiere DNG a los
 * proveedores sin regla y se omite en filas clasificadas.
 */
export function crearEvaluarCompras(
  proveedoresConocidos: readonly { tipo: string; numero: string }[],
  opciones: OpcionesEvaluar = { xmlSimuladoEnReglas: false },
): (c: CompraEvaluable) => HallazgoJson[] {
  const conRegla = opciones.proveedoresConRegla ?? [];
  const contexto: ContextoReglas = {
    // Un proveedor con regla aprendida no es nuevo (021, D-7): se suma al historial, normalizado igual.
    proveedoresConocidos: proveedoresValidos([...proveedoresConocidos, ...conRegla]),
    proveedoresIsc: proveedoresValidos(opciones.proveedoresIsc ?? []),
    proveedoresIcbper: proveedoresValidos(opciones.proveedoresIcbper ?? []),
    diccionario: DICCIONARIO_GLOSAS_BASE,
    ...(opciones.reglasApagadas === undefined ? {} : { reglasApagadas: [...opciones.reglasApagadas] }),
    // 025 (D-8): con perfil, el modo estándar y los proveedores con regla (que R-STD no sugiere); sin él, el contexto de 021.
    ...(opciones.perfil === undefined
      ? {}
      : { modoEstandar: cumpleModoEstandar(opciones.perfil), proveedoresConRegla: proveedoresValidos(conRegla) }),
    ...(opciones.gastos === undefined ? {} : { gastos: opciones.gastos }),
  };
  // El contexto se valida UNA vez, aquí (T25c): un contexto inválido (p. ej. un código apagado desconocido) es un defecto del
  // llamador y falla aquí (EntradaReglasInvalidaError) en vez de dejar cada compra sin hallazgos en silencio; cada compra solo
  // valida su fila, así que el costo por fila no depende de cuántos proveedores y reglas tenga el contexto.
  const evaluarReglas = crearEvaluadorReglas(contexto);
  return (c) => {
    try {
      const montos = montosGuardados(c);
      const resultado = evaluarReglas([filaDeCompra(c, montos, resumenXml(c, opciones))]);
      const porRegla = new Map<string, HallazgoJson>();
      for (const h of resultado.hallazgos) {
        // R-NEW y R-STD resueltos por el contador (la fila ya está `clasificada`) no reaparecen (D-4; 025, D-8).
        if ((h.regla === "R-NEW" || h.regla === "R-STD") && c.clasificada) continue;
        if (!porRegla.has(h.regla)) porRegla.set(h.regla, hallazgoAJson(h));
      }
      return [...porRegla.values()];
    } catch (e) {
      // Solo una compra que las reglas o el dinero no aceptan queda sin hallazgos (D-4); un defecto de programa se propaga.
      if (e instanceof ReglasError || e instanceof DineroError) return [];
      throw e;
    }
  };
}
