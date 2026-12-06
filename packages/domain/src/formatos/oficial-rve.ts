// Formato oficial RVIE (043): Anexo 3 de la RS 112-2021, reemplazo de la propuesta, 33 campos (plan, Apéndice A.2).
// Oficial (R-1): validado con el PVSIRE el 2026-12-06 (T10). El CAR (campo 4) va siempre vacío.
import type { Entero } from "../texto/entero";
import { LARGO_MONTO_OFICIAL, PATRON_MONTO_PEGADO } from "./montos-oficial";
import { nombreOficialRvie } from "./nombres";
import { FEC, MONEDA, NDOC, NUM, PER, SER, TC, TCP, TDOC } from "./patrones-oficiales";
import type { CampoTxt, FormatoTxt, TipoCampo } from "./tipos";

function campo(nombre: string, obligatorio: boolean, longitudMax: Entero, tipo: TipoCampo, patron?: RegExp): CampoTxt {
  return patron === undefined ? { nombre, obligatorio, longitudMax, tipo } : { nombre, obligatorio, longitudMax, tipo, patron };
}

const monto = (nombre: string): CampoTxt => campo(nombre, true, LARGO_MONTO_OFICIAL, "monto", PATRON_MONTO_PEGADO);

/** Número del anexo → nombre del campo (columna n = campo n). */
export const POSICIONES: Readonly<Record<Entero, string>> = Object.freeze({
  1: "rucDeclarante",
  2: "razonSocialDeclarante",
  3: "periodo",
  4: "car",
  5: "fechaEmision",
  6: "fechaVencimiento",
  7: "tipoComprobante",
  8: "serie",
  9: "numero",
  10: "numeroFinal",
  11: "tipoDocContraparte",
  12: "docContraparte",
  13: "nombreContraparte",
  14: "valorExportacion",
  15: "baseGravada",
  16: "descuentoBase",
  17: "igv",
  18: "descuentoIgv",
  19: "exonerada",
  20: "inafecta",
  21: "isc",
  22: "biIvap",
  23: "ivap",
  24: "icbper",
  25: "otros",
  26: "total",
  27: "moneda",
  28: "tipoCambio",
  29: "modFecha",
  30: "modTipo",
  31: "modSerie",
  32: "modNumero",
  33: "idProyecto",
});

/** Definición de entrada; RegistroFormatos.desde la copia y la congela en REGISTRO_FORMATOS. */
export const FORMATO_OFICIAL_RVIE: FormatoTxt = {
  id: "RVIE-ANEXO3",
  libro: "ventas",
  codigoLibro: "140400",
  version: "anexo3-rs112-2021",
  vigenteDesde: "202301",
  // Validado con el PVSIRE el 2026-12-06 (T10).
  oficial: true,
  codificacion: "latin1",
  separador: "|",
  finDeLinea: "\r\n",
  palotFinal: false,
  negativo: "pegado",
  car: "vacio",
  permiteVacio: true,
  incluyeExcluidas: false,
  campos: [
    campo("rucDeclarante", true, 11, "ruc"),
    campo("razonSocialDeclarante", true, 1500, "texto"),
    campo("periodo", true, 6, "codigo", PER),
    campo("car", false, 27, "codigo"),
    campo("fechaEmision", true, 10, "fecha", FEC),
    campo("fechaVencimiento", false, 10, "fecha", FEC),
    campo("tipoComprobante", true, 2, "codigo", TCP),
    campo("serie", true, 20, "codigo", SER),
    campo("numero", true, 20, "codigo", NUM),
    campo("numeroFinal", false, 20, "codigo"),
    // 11 a 13: obligatorios según el tipo y el total (C-3); los exige la prevalidación del formato oficial.
    campo("tipoDocContraparte", false, 1, "codigo", TDOC),
    campo("docContraparte", false, 15, "codigo", NDOC),
    campo("nombreContraparte", false, 1500, "texto"),
    monto("valorExportacion"),
    monto("baseGravada"),
    monto("descuentoBase"),
    monto("igv"),
    monto("descuentoIgv"),
    monto("exonerada"),
    monto("inafecta"),
    monto("isc"),
    monto("biIvap"),
    monto("ivap"),
    monto("icbper"),
    monto("otros"),
    monto("total"),
    campo("moneda", true, 3, "codigo", MONEDA),
    campo("tipoCambio", false, 5, "tc", TC),
    campo("modFecha", false, 10, "fecha", FEC),
    campo("modTipo", false, 2, "codigo", TCP),
    campo("modSerie", false, 20, "codigo", SER),
    campo("modNumero", false, 20, "codigo", NUM),
    campo("idProyecto", false, 50, "codigo"),
  ],
  nombre: nombreOficialRvie,
};
