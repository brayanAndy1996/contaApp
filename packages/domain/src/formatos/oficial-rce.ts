// Formato oficial RCE (043): Anexo 11 de la RS 040-2022, reemplazo de la propuesta, 37 campos (plan, Apéndice A.1).
// Oficial (R-1): validado con el PVSIRE el 2026-12-06 (T10), en las dos variantes del CAR; queda `vacio`. Los parámetros de R-2 y R-6
// viven aquí y en un solo lugar: codificación, fin de línea, palote final, negativo y CAR.
import type { Entero } from "../texto/entero";
import { LARGO_MONTO_OFICIAL, PATRON_MONTO_PEGADO } from "./montos-oficial";
import { nombreOficialRce } from "./nombres";
import { ANIO, CAR, FEC, MONEDA, NDOC, NUM, PER, SER, TC, TCP, TDOC, ADU } from "./patrones-oficiales";
import type { CampoTxt, FormatoTxt, TipoCampo } from "./tipos";

function campo(nombre: string, obligatorio: boolean, longitudMax: Entero, tipo: TipoCampo, patron?: RegExp): CampoTxt {
  return patron === undefined ? { nombre, obligatorio, longitudMax, tipo } : { nombre, obligatorio, longitudMax, tipo, patron };
}

const monto = (nombre: string): CampoTxt => campo(nombre, true, LARGO_MONTO_OFICIAL, "monto", PATRON_MONTO_PEGADO);

/** Tipo de comprobante del reemplazo: nunca 91, 97 ni 98 (C-4). */
const TCP_RCE = /^(?!9[178]$)[0-9]{2}$/;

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
  9: "damAnio",
  10: "numero",
  11: "numeroFinal",
  12: "tipoDocProveedor",
  13: "numeroDocProveedor",
  14: "razonSocial",
  15: "biDg",
  16: "igvDg",
  17: "biDgng",
  18: "igvDgng",
  19: "biDng",
  20: "igvDng",
  21: "noGravado",
  22: "isc",
  23: "icbper",
  24: "otrosTributos",
  25: "total",
  26: "moneda",
  27: "tipoCambio",
  28: "modFecha",
  29: "modTipo",
  30: "modSerie",
  31: "modDam",
  32: "modNumero",
  33: "clasificacion",
  34: "idProyecto",
  35: "porcentajeParticipacion",
  36: "imb",
  37: "carOriginal",
});

/** Definición de entrada; RegistroFormatos.desde la copia y la congela en REGISTRO_FORMATOS. */
export const FORMATO_OFICIAL_RCE: FormatoTxt = {
  id: "RCE-ANEXO11",
  libro: "compras",
  codigoLibro: "080400",
  version: "anexo11-rs040-2022",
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
    campo("car", false, 27, "codigo", CAR),
    campo("fechaEmision", true, 10, "fecha", FEC),
    campo("fechaVencimiento", false, 10, "fecha", FEC),
    campo("tipoComprobante", true, 2, "codigo", TCP_RCE),
    campo("serie", true, 20, "codigo", SER),
    campo("damAnio", false, 4, "codigo", ANIO),
    campo("numero", true, 20, "codigo", NUM),
    campo("numeroFinal", false, 20, "codigo"),
    campo("tipoDocProveedor", true, 1, "codigo", TDOC),
    campo("numeroDocProveedor", true, 15, "codigo", NDOC),
    campo("razonSocial", true, 1500, "texto"),
    monto("biDg"),
    monto("igvDg"),
    monto("biDgng"),
    monto("igvDgng"),
    monto("biDng"),
    monto("igvDng"),
    monto("noGravado"),
    monto("isc"),
    monto("icbper"),
    monto("otrosTributos"),
    monto("total"),
    campo("moneda", true, 3, "codigo", MONEDA),
    campo("tipoCambio", false, 5, "tc", TC),
    campo("modFecha", false, 10, "fecha", FEC),
    campo("modTipo", false, 2, "codigo", TCP),
    campo("modSerie", false, 20, "codigo", SER),
    campo("modDam", false, 3, "codigo", ADU),
    campo("modNumero", false, 20, "codigo", NUM),
    campo("clasificacion", false, 1, "codigo"),
    campo("idProyecto", false, 50, "codigo"),
    campo("porcentajeParticipacion", false, 5, "codigo"),
    monto("imb"),
    campo("carOriginal", false, 27, "codigo"),
  ],
  nombre: nombreOficialRce,
};
