/**
 * TXT de la propuesta de compras (RCE) → `FilaPropuestaSire` (plan 041, «Mapeo»; spec CA-3, CA-5, CA-6, CA-7).
 * Síncrona y pura. Columnas por nombre normalizado; el proveedor es `Apellidos Nombres/ Razón Social` (col. 14), nunca
 * la del contribuyente. Se valida TODO el archivo antes de devolver filas.
 */
import { validarDatosOficiales } from "../datos-oficiales.js";
import type { FilaPropuestaSire } from "../filas.js";
import type { TxtLeido } from "./leer-txt.js";
import {
  celda,
  celdaOpcional,
  columnas,
  columnasOpcionales,
  fecha,
  fechaOpcional as fechaOpc,
  filaInvalida,
  moneda,
  monto,
  obligatorio,
  sinEquivalente,
  tipoCambio,
  verificarPropias,
  type EsperadoTxt,
} from "./valores.js";

export type { EsperadoTxt } from "./valores.js";

const C = {
  ruc: "RUC",
  periodo: "Periodo",
  tipo: "Tipo CP/Doc.",
  serie: "Serie del CDP",
  numero: "Nro CP o Doc. Nro Inicial (Rango)",
  tipoDoc: "Tipo Doc Identidad",
  nroDoc: "Nro Doc Identidad",
  razonSocial: "Apellidos Nombres/ Razón Social",
  fecha: "Fecha de emisión",
  moneda: "Moneda",
  tipoCambio: "Tipo de Cambio",
  biDg: "BI Gravado DG",
  igvDg: "IGV / IPM DG",
  biDgng: "BI Gravado DGNG",
  igvDgng: "IGV / IPM DGNG",
  biDng: "BI Gravado DNG",
  igvDng: "IGV / IPM DNG",
  noGravado: "Valor Adq. NG",
  isc: "ISC",
  icbper: "ICBPER",
  otros: "Otros Trib/ Cargos",
  total: "Total CP",
} as const;

/**
 * Spec 043 (D-6, apéndice A.4): columnas con los datos para SUNAT. OPCIONALES: un export sin ellas (o sin su valor) da la misma fila
 * de siempre y no rompe 041 ni 044.
 */
const OPCIONALES = {
  car: "CAR SUNAT",
  vencimiento: "Fecha Vcto/Pago",
  damAnio: "Año",
  modFecha: "Fecha Emisión Doc Modificado",
  modTipo: "Tipo CP Modificado",
  modSerie: "Serie CP Modificado",
  modDam: "COD. DAM O DSI",
  modNumero: "Nro CP Modificado",
} as const;

/** P-2: columnas monetarias o de rango sin equivalente en el puerto (requeridas; solo vacías o cero). */
const SIN_EQUIVALENTE = ["IMB", "Nro Final (Rango)"] as const;

const REQUERIDAS: readonly string[] = [...Object.values(C), ...SIN_EQUIVALENTE];

export function mapearCompras(txt: TxtLeido, esperado: EsperadoTxt): FilaPropuestaSire[] {
  const indice = columnas(txt.encabezado, REQUERIDAS);
  const i = Object.fromEntries(Object.entries(C).map(([k, n]) => [k, indice(n)])) as Record<keyof typeof C, number>;
  const colSinEquivalente = SIN_EQUIVALENTE.map((nombre) => ({ nombre, i: indice(nombre) }));
  const opcional = columnasOpcionales(txt.encabezado, Object.values(OPCIONALES));
  const o = Object.fromEntries(Object.entries(OPCIONALES).map(([k, n]) => [k, opcional(n)])) as Record<keyof typeof OPCIONALES, number | undefined>;
  verificarPropias(txt.filas, i.ruc, i.periodo, esperado);

  return txt.filas.map((f) => {
    const m = moneda(celda(f, i.moneda));
    const fila: FilaPropuestaSire = {
      tipo: obligatorio(celda(f, i.tipo)),
      serie: celda(f, i.serie),
      numero: obligatorio(celda(f, i.numero)),
      rucContraparte: celda(f, i.nroDoc),
      razonSocialContraparte: celda(f, i.razonSocial),
      fechaEmision: fecha(celda(f, i.fecha)),
      moneda: m,
      biDg: monto(celda(f, i.biDg), m),
      igvDg: monto(celda(f, i.igvDg), m),
      biDgng: monto(celda(f, i.biDgng), m),
      igvDgng: monto(celda(f, i.igvDgng), m),
      biDng: monto(celda(f, i.biDng), m),
      igvDng: monto(celda(f, i.igvDng), m),
      noGravado: monto(celda(f, i.noGravado), m),
      isc: monto(celda(f, i.isc), m),
      icbper: monto(celda(f, i.icbper), m),
      otros: monto(celda(f, i.otros), m),
      total: monto(celda(f, i.total), m),
    };
    const tipoDoc = celda(f, i.tipoDoc);
    if (tipoDoc !== "") fila.tipoDocContraparte = tipoDoc;
    if (m === "USD") fila.tipoCambio = tipoCambio(celda(f, i.tipoCambio));
    for (const c of colSinEquivalente) sinEquivalente(celda(f, c.i), c.nombre);
    const datos = datosOficiales(f, o, fila.tipo);
    if (datos !== undefined) fila.datosOficiales = datos;
    return fila;
  });
}

/**
 * Los datos para SUNAT de una fila: solo lo que la celda trae (una celda vacía no es un dato). Las fechas `DD/MM/AAAA` pasan a
 * AAAA-MM-DD y el año de la DAM queda como texto. Un valor ilegible vuelve ilegible la fila (`fila_invalida`), como cualquier celda.
 */
function datosOficiales(
  f: readonly string[],
  o: Record<keyof typeof OPCIONALES, number | undefined>,
  tipo: string,
): FilaPropuestaSire["datosOficiales"] {
  const crudo = {
    car: celdaOpcional(f, o.car),
    fechaVencimiento: fechaOpc(celdaOpcional(f, o.vencimiento)),
    damAnio: celdaOpcional(f, o.damAnio),
    modificado: {
      fecha: fechaOpc(celdaOpcional(f, o.modFecha)),
      tipo: celdaOpcional(f, o.modTipo),
      serie: celdaOpcional(f, o.modSerie),
      numero: celdaOpcional(f, o.modNumero),
      dam: celdaOpcional(f, o.modDam),
    },
  };
  // H-043-9: un dato que no aplica al tipo y es ilegible (relleno) se trata como vacío; si aplica, la fila es ilegible.
  const datos = validarDatosOficiales("compras", crudo, tipo);
  if (datos === null) throw filaInvalida();
  return datos;
}
