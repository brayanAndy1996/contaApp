// Spec 060a · T12, ronda adversarial 1: celdas hostiles en las 7 columnas nuevas y en el rango, y la fila leída hasta el TXT (R-1, R-9, CA-2,
// CA-6). Datos inventados; RUC de fixtures/rucs-prueba.json.
import { generarTxt, validarFilaVenta, ventaAFila, type VentaLeidaPlana } from "@contapp/domain";
import { describe, expect, it } from "vitest";
import { capturarSync, esperarError, fixture, sinSecretos } from "../pruebas/ayudas-http.js";
import { conCelda, conEncabezado, sinColumna } from "../pruebas/ayudas-txt.js";
import { leerTxt } from "./leer-txt.js";
import { mapearVentas } from "./mapeo-ventas.js";

const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const CA1 = fixture("ventas-propuesta-202610-060.txt");
const RANGO = "Nro Final (Rango)";
const COLUMNAS = ["Valor Facturado Exportación", "Dscto BI", "Dscto IGV / IPM", "BI Grav IVAP", "IVAP", "Valor FOB Embarcado", "Valor OP Gratuitas"] as const;
const mapear = (b: Uint8Array) => mapearVentas(leerTxt(b), ESPERADO);
const falla = (b: Uint8Array): unknown => capturarSync(() => mapear(b));

describe("060 adv · celdas hostiles", () => {
  const HOSTILES = ["5\u00a0", "\u00a0", "５", "+5", "--5", "5-", "(5)", "- 5", ".5", "5.", "1e2", "0x10", "=1+1", "NaN", "-", "null", "1234567890123", "0.005", "5\u202e", "S/5"];

  it.each(COLUMNAS)("%s: ninguna se lee como 0.00 ni se redondea; todas son fila_invalida y no copian la celda", (col) => {
    for (const v of HOSTILES) {
      const e = falla(conCelda(CA1, 2, col, v));
      esperarError(e, "ErrorDatosSire", "fila_invalida");
      if (v.length > 4) sinSecretos(e, [v]);
    }
  });

  it.each(["\u00a0", "０", "0.000", "+0", "0,00", "=0", "300-320", "0 1", "0x0"])("rango «%s»: no pasa por vacío ni por cero", (v) => {
    esperarError(falla(conCelda(CA1, 5, RANGO, v)), "ErrorDatosSire", "rango_no_soportado");
  });

  it("el rango de la última fila gana a un monto ilegible de la primera, y una fila ajena gana al rango", () => {
    const conRango = conCelda(CA1, 5, RANGO, "320");
    esperarError(falla(conCelda(conRango, 1, "Dscto BI", "abc")), "ErrorDatosSire", "rango_no_soportado");
    esperarError(falla(conCelda(conRango, 1, "Periodo", "202609")), "ErrorDatosSire", "respuesta_ajena");
  });

  it.each([...COLUMNAS, RANGO])("sin la columna «%s», o repetida con otras mayúsculas: encabezado, nunca 0.00 en silencio", (col) => {
    esperarError(falla(sinColumna(CA1, col)), "ErrorPortalSire", "encabezado");
    const repetida = conEncabezado(CA1, (c) => c.map((x) => (x === "CLU" ? ` ${col.toUpperCase()} ` : x)));
    expect(repetida).not.toEqual(CA1);
    esperarError(falla(repetida), "ErrorPortalSire", "encabezado");
  });
});

describe("060 adv · de la propuesta al archivo", () => {
  it("doce valores distintos en la F001-1: los 13 montos llegan a los campos 14 a 26 sin cambiar de columna", () => {
    const celdas: Record<string, string> = {
      "Valor Facturado Exportación": "7", "BI Gravada": "100", "Dscto BI": "-50", "IGV / IPM": "18", "Dscto IGV / IPM": "-9", "Mto Exonerado": "5",
      "Mto Inafecto": "3", ISC: "11", "BI Grav IVAP": "200", IVAP: "8", ICBPER: "0.5", "Otros Tributos": "1", "Total CP": "294.5",
      "Valor FOB Embarcado": "777.77", "Valor OP Gratuitas": "888.88",
    };
    const bytes = Object.entries(celdas).reduce((b, [c, v]) => conCelda(b, 1, c, v), CA1);
    const cruda = mapear(bytes)[0]!;
    const r = validarFilaVenta(cruda);
    if (!r.ok) throw new Error("la fila leída no es válida");
    expect(r.cuadra).toBe(true);
    const leida = {
      ...r.fila, id: "f1", origen: "sire", fecha: r.fila.fechaEmision, tipoDocContraparte: r.fila.tipoDocContraparte ?? "", tipoCambio: null, excluida: false,
      monedaMontos: null,
      datosOficiales: cruda.datosOficiales,
    } as VentaLeidaPlana;
    const cabecera = { rucDeclarante: ESPERADO.ruc, razonSocialDeclarante: "PRUEBA CONTRIBUYENTE SAC", periodo: "202610", libro: "ventas" } as const;
    const { bytes: txt } = generarTxt([ventaAFila(leida)], cabecera);
    const campos = new TextDecoder("latin1").decode(txt).split("|").slice(13, 26);
    expect(campos).toEqual(["7.00", "100.00", "-50.00", "18.00", "-9.00", "5.00", "3.00", "11.00", "200.00", "8.00", "0.50", "1.00", "294.50"]);
  });
});
