// Spec 043 · T8 (H-043-9, H-043-3/7): relleno en columnas que no aplican al tipo y nombre del cliente recortado.
import { describe, expect, it } from "vitest";
import { fixture } from "../pruebas/ayudas-http.js";
import { conCelda } from "../pruebas/ayudas-txt.js";
import { validarDatosOficiales } from "../datos-oficiales.js";
import { leerTxt } from "./leer-txt.js";
import { mapearCompras } from "./mapeo-compras.js";
import { mapearVentas } from "./mapeo-ventas.js";

const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");

describe("H-043-9 · relleno solo se ignora donde el dato no aplica", () => {
  it("factura con «Año» = «0»: la fila no gana el año; con un año legible se guarda igual", () => {
    const filas = mapearCompras(leerTxt(conCelda(COMPRAS, 1, "Año", "0")), ESPERADO) as { datosOficiales?: { damAnio?: string } }[];
    expect(filas[0]!.datosOficiales?.damAnio).toBeUndefined();
    const legible = mapearCompras(leerTxt(conCelda(COMPRAS, 1, "Año", "2026")), ESPERADO) as { datosOficiales?: { damAnio?: string } }[];
    expect(legible[0]!.datosOficiales?.damAnio).toBe("2026");
  });

  it("donde el dato SÍ aplica (vencimiento de un tipo 14, año de una DAM 50) un valor ilegible sigue volviendo ilegible la fila", () => {
    expect(validarDatosOficiales("compras", { fechaVencimiento: "00/00/0000" }, "14")).toBeNull();
    expect(validarDatosOficiales("compras", { damAnio: "0" }, "50")).toBeNull();
    expect(validarDatosOficiales("compras", { damAnio: "0" }, "01")).toBeUndefined();
    expect(validarDatosOficiales("ventas", { modificado: { fecha: "2026-13-01", tipo: "01", serie: "F001", numero: "1" } }, "07")).toBeNull();
    expect(validarDatosOficiales("ventas", { modificado: { fecha: "2026-13-01", tipo: "01", serie: "F001", numero: "1" } }, "01")).toEqual({
      modificado: { fecha: "", tipo: "01", serie: "F001", numero: "1" },
    });
  });
});

describe("H-043-3/7 · nombre del cliente del export", () => {
  it("se recorta; solo espacios es sin dato", () => {
    const b = conCelda(conCelda(VENTAS, 1, "Apellidos Nombres/ Razón Social", "  CLIENTE SAC  "), 3, "Apellidos Nombres/ Razón Social", "   ");
    const filas = mapearVentas(leerTxt(b), ESPERADO) as { datosOficiales?: { nombreContraparte?: string } }[];
    expect(filas[0]!.datosOficiales?.nombreContraparte).toBe("CLIENTE SAC");
    expect(filas[2]!.datosOficiales?.nombreContraparte).toBeUndefined();
  });
});
