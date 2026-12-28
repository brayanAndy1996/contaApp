/**
 * TXT de la propuesta de ventas (RVIE) → `FilaVentaSire` (plan 041, «Mapeo»; spec CA-4, CA-5, CA-6, CA-7, P-5).
 * Síncrona y pura. Columnas por nombre normalizado (`Ruc`; el BOM ya lo quitó `leerTxt`). Consumidor final (tipo y
 * número de documento vacíos, o `-` como los manda el SIRE real) = `docContraparte` "-" sin `tipoDocContraparte`. Se valida TODO antes de devolver filas.
 */
import { validarDatosOficiales } from "../datos-oficiales.js";
import type { FilaVentaSire } from "../filas.js";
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
  sinRango,
  tipoCambio,
  verificarPropias,
  type EsperadoTxt,
} from "./valores.js";

const C = {
  ruc: "Ruc",
  periodo: "Periodo",
  tipo: "Tipo CP/Doc.",
  serie: "Serie del CDP",
  numero: "Nro CP o Doc. Nro Inicial (Rango)",
  tipoDoc: "Tipo Doc Identidad",
  nroDoc: "Nro Doc Identidad",
  fecha: "Fecha de emisión",
  moneda: "Moneda",
  tipoCambio: "Tipo Cambio",
  baseGravada: "BI Gravada",
  igv: "IGV / IPM",
  exonerada: "Mto Exonerado",
  inafecta: "Mto Inafecto",
  isc: "ISC",
  icbper: "ICBPER",
  otros: "Otros Tributos",
  total: "Total CP",
  // Spec 060a (R-1).
  exportacion: "Valor Facturado Exportación",
  descuentoBase: "Dscto BI",
  descuentoIgv: "Dscto IGV / IPM",
  baseIvap: "BI Grav IVAP",
  ivap: "IVAP",
  valorFob: "Valor FOB Embarcado",
  opGratuitas: "Valor OP Gratuitas",
  rango: "Nro Final (Rango)",
} as const;

/**
 * Spec 043 (D-6, apéndice A.4): columnas con los datos para SUNAT. OPCIONALES. El nombre del cliente es `Apellidos Nombres/ Razón Social`
 * (col. 13), NUNCA `Razon Social` (col. 2, el declarante). El CAR de ventas se ignora (el RVIE lo lleva vacío) y no hay DAM.
 */
const OPCIONALES = {
  vencimiento: "Fecha Vcto/Pago",
  modFecha: "Fecha Emisión Doc Modificado",
  modTipo: "Tipo CP Modificado",
  modSerie: "Serie CP Modificado",
  modNumero: "Nro CP Modificado",
  nombre: "Apellidos Nombres/ Razón Social",
} as const;

const REQUERIDAS: readonly string[] = Object.values(C);

const CONSUMIDOR_FINAL = "-";

export function mapearVentas(txt: TxtLeido, esperado: EsperadoTxt): FilaVentaSire[] {
  const indice = columnas(txt.encabezado, REQUERIDAS);
  const i = Object.fromEntries(Object.entries(C).map(([k, n]) => [k, indice(n)])) as Record<keyof typeof C, number>;
  const opcional = columnasOpcionales(txt.encabezado, Object.values(OPCIONALES));
  const o = Object.fromEntries(Object.entries(OPCIONALES).map(([k, n]) => [k, opcional(n)])) as Record<keyof typeof OPCIONALES, number | undefined>;
  verificarPropias(txt.filas, i.ruc, i.periodo, esperado);
  // 060a (R-9): primero el rango de todo el archivo, para que su motivo no lo tape otro error de fila.
  for (const f of txt.filas) sinRango(celda(f, i.rango));

  return txt.filas.map((f) => {
    const m = moneda(celda(f, i.moneda));
    // Consumidor final: el SIRE real manda `-` en tipo y número de documento (también puede venir vacío). Ambos = sin documento.
    const sinDoc = (v: string): string => (v === CONSUMIDOR_FINAL ? "" : v);
    const tipoDoc = sinDoc(celda(f, i.tipoDoc));
    const nroDoc = sinDoc(celda(f, i.nroDoc));
    const montoOCero = (v: string): string => (v === "" ? "0.00" : monto(v, m));
    const fila: FilaVentaSire = {
      tipo: obligatorio(celda(f, i.tipo)),
      serie: celda(f, i.serie),
      numero: obligatorio(celda(f, i.numero)),
      docContraparte: nroDoc === "" ? CONSUMIDOR_FINAL : nroDoc,
      fechaEmision: fecha(celda(f, i.fecha)),
      moneda: m,
      baseGravada: monto(celda(f, i.baseGravada), m),
      igv: monto(celda(f, i.igv), m),
      exonerada: monto(celda(f, i.exonerada), m),
      inafecta: monto(celda(f, i.inafecta), m),
      isc: monto(celda(f, i.isc), m),
      icbper: monto(celda(f, i.icbper), m),
      otros: monto(celda(f, i.otros), m),
      exportacion: montoOCero(celda(f, i.exportacion)),
      descuentoBase: montoOCero(celda(f, i.descuentoBase)),
      descuentoIgv: montoOCero(celda(f, i.descuentoIgv)),
      baseIvap: montoOCero(celda(f, i.baseIvap)),
      ivap: montoOCero(celda(f, i.ivap)),
      total: monto(celda(f, i.total), m),
    };
    if (tipoDoc !== "") fila.tipoDocContraparte = tipoDoc;
    const tc = celda(f, i.tipoCambio);
    if (m === "USD" && tc !== "") fila.tipoCambio = tipoCambio(tc);
    const fob = celda(f, i.valorFob);
    if (fob !== "") fila.valorFob = monto(fob, m);
    const gratuitas = celda(f, i.opGratuitas);
    if (gratuitas !== "") fila.opGratuitas = monto(gratuitas, m);
    // H-043-9: un dato que no aplica al tipo y es ilegible (relleno) se trata como vacío; si aplica, la fila es ilegible.
    const datos = validarDatosOficiales("ventas", {
      fechaVencimiento: fechaOpc(celdaOpcional(f, o.vencimiento)),
      modificado: {
        fecha: fechaOpc(celdaOpcional(f, o.modFecha)),
        tipo: celdaOpcional(f, o.modTipo),
        serie: celdaOpcional(f, o.modSerie),
        numero: celdaOpcional(f, o.modNumero),
      },
      nombreContraparte: celdaOpcional(f, o.nombre),
    }, fila.tipo);
    if (datos === null) throw filaInvalida();
    if (datos !== undefined) fila.datosOficiales = datos;
    return fila;
  });
}
