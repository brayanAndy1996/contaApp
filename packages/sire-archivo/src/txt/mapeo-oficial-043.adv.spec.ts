// Spec 043 · T7 adversarial (ronda 1): columnas nuevas del export de la propuesta (D-6, apéndice A.4, punto [B] 9).
// El formato real de esas celdas no está confirmado; un dato que NO aplica al tipo de la fila (año de la DAM en una factura,
// vencimiento en una factura) no debería tumbar toda la descarga (041) ni la importación (044). Lo que falla es un hallazgo.
import { describe, expect, it } from "vitest";
import { fixture } from "../pruebas/ayudas-http.js";
import { conCelda } from "../pruebas/ayudas-txt.js";
import { leerTxt } from "./leer-txt.js";
import { mapearCompras } from "./mapeo-compras.js";
import { mapearVentas } from "./mapeo-ventas.js";

const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");

describe("H-043 · celda de relleno en una columna nueva que no aplica al tipo de la fila", () => {
  it.each([
    ["Año", "0"],
    ["Año", "0000"],
    ["Fecha Vcto/Pago", "00/00/0000"],
  ])("factura 01 con %s = %j: la descarga no se cae (el dato no aplica a la factura)", (columna, valor) => {
    // Fila 1 = factura F001-1040 (tipo 01): ni año de DAM ni vencimiento se escriben en su línea del RCE.
    expect(() => mapearCompras(leerTxt(conCelda(COMPRAS, 1, columna, valor)), ESPERADO)).not.toThrow();
  });
});

describe("caracterización · lo que el export trae y el RVIE no podrá escribir", () => {
  it("nombre del cliente con «/» o fuera de latin1 se guarda tal cual (la venta no se edita: bloqueará el RVIE)", () => {
    // Fila 3 = boleta B001-290 de 118.00 al consumidor final: el nombre es opcional para el anexo.
    const b = conCelda(conCelda(VENTAS, 3, "Apellidos Nombres/ Razón Social", "CLIENTE A/B"), 1, "Apellidos Nombres/ Razón Social", "D’ONOFRIO SAC");
    const filas = mapearVentas(leerTxt(b), ESPERADO) as { datosOficiales?: { nombreContraparte?: string } }[];
    expect(filas[2]!.datosOficiales?.nombreContraparte).toBe("CLIENTE A/B");
    expect(filas[0]!.datosOficiales?.nombreContraparte).toBe("D’ONOFRIO SAC");
  });

  it("documento modificado parcial (solo el tipo) se guarda con «» en lo que falta: lo rechazará la prevalidación", () => {
    const b = conCelda(COMPRAS, 2, "Tipo CP Modificado", "01");
    const f = mapearCompras(leerTxt(b), ESPERADO)[1] as { datosOficiales?: { modificado?: unknown } };
    expect(f.datosOficiales?.modificado).toEqual({ fecha: "", tipo: "01", serie: "", numero: "" });
  });
});
