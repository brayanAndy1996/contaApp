import { describe, expect, it } from "vitest";
import { mismoEncabezado } from "./encabezados.js";

// 044 T1: `mismoEncabezado` se probaba desde el cliente HTTP de sunat; ahora el paquete lo cubre por su cuenta.
describe("mismoEncabezado", () => {
  it("true si las columnas coinciden tras normalizar mayúsculas, espacios y BOM", () => {
    expect(mismoEncabezado(["RUC", "Total CP"], ["﻿ruc ", "TOTAL   CP"])).toBe(true);
  });

  it("false si cambia la cantidad de columnas o alguna columna", () => {
    expect(mismoEncabezado(["RUC", "Total CP"], ["RUC"])).toBe(false);
    expect(mismoEncabezado(["RUC", "Total CP"], ["RUC", "Moneda"])).toBe(false);
  });
});
