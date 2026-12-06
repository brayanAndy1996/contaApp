import { describe, expect, it } from "vitest";
import {
  VALORES_DATOS_VACIOS,
  armarAlta,
  armarEdicion,
  armarEdicionVenta,
  camposVisibles,
  exigeNombreCliente,
  pideCodigoDam,
  valoresDesde,
} from "./datos-sunat";

// Spec 043 · T6 (R-4, C-2 a C-4): qué campos pide cada tipo y cómo se arma `datosOficiales` (alta y edición con mezcla por dato).

const v = (parcial: Partial<typeof VALORES_DATOS_VACIOS>) => ({ ...VALORES_DATOS_VACIOS, ...parcial });

describe("camposVisibles", () => {
  it("compras: vencimiento en 14, 46 y 50 a 54; modificado en 07, 08, 87, 88; año DAM en 50 a 54; CAR siempre", () => {
    for (const t of ["14", "46", "50", "51", "52", "53", "54"]) expect(camposVisibles("compras", t).vencimiento, t).toBe(true);
    for (const t of ["01", "03", "07"]) expect(camposVisibles("compras", t).vencimiento, t).toBe(false);
    for (const t of ["07", "08", "87", "88"]) expect(camposVisibles("compras", t).modificado, t).toBe(true);
    expect(camposVisibles("compras", "01").modificado).toBe(false);
    expect(camposVisibles("compras", "52").damAnio).toBe(true);
    expect(camposVisibles("compras", "46").damAnio).toBe(false);
    expect(camposVisibles("compras", "01").car).toBe(true);
    expect(camposVisibles("compras", "01").nombreCliente).toBe(false);
  });

  it("ventas: vencimiento solo en 14, sin año DAM ni CAR, con nombre del cliente", () => {
    expect(camposVisibles("ventas", "14").vencimiento).toBe(true);
    expect(camposVisibles("ventas", "46").vencimiento).toBe(false);
    expect(camposVisibles("ventas", "52").damAnio).toBe(false);
    expect(camposVisibles("ventas", "01").car).toBe(false);
    expect(camposVisibles("ventas", "01").nombreCliente).toBe(true);
    expect(camposVisibles("ventas", "08").modificado).toBe(true);
  });

  it("el código de aduana solo en compras con un modificado 50 o 52", () => {
    expect(pideCodigoDam("compras", "50")).toBe(true);
    expect(pideCodigoDam("compras", "52")).toBe(true);
    expect(pideCodigoDam("compras", "01")).toBe(false);
    expect(pideCodigoDam("ventas", "50")).toBe(false);
  });
});

describe("exigeNombreCliente", () => {
  it("factura siempre; boleta 03/12 en soles desde 700.00; USD lo decide el servidor", () => {
    expect(exigeNombreCliente("01", "PEN", "10.00")).toBe(true);
    expect(exigeNombreCliente("03", "PEN", "700.00")).toBe(true);
    expect(exigeNombreCliente("12", "PEN", "1500.50")).toBe(true);
    expect(exigeNombreCliente("03", "PEN", "699.99")).toBe(false);
    expect(exigeNombreCliente("03", "USD", "5000.00")).toBe(false);
    expect(exigeNombreCliente("03", "PEN", "abc")).toBe(false);
    expect(exigeNombreCliente("07", "PEN", "5000.00")).toBe(false);
  });
});

describe("armarAlta", () => {
  it("sin datos escritos no envía datosOficiales", () => {
    expect(armarAlta("compras", "14", VALORES_DATOS_VACIOS)).toEqual({ ok: true, datos: undefined });
  });

  it("compras tipo 52: vencimiento, año y modificado con código de aduana; los campos de otro tipo no viajan", () => {
    const r = armarAlta(
      "compras",
      "52",
      v({ fechaVencimiento: "2026-10-20", damAnio: "2026", nombreContraparte: "NO VA", modFecha: "2026-09-01", modTipo: "50", modSerie: "118", modNumero: "123", modDam: "235" }),
    );
    // 52 no es nota: el modificado no viaja.
    expect(r).toEqual({ ok: true, datos: { fechaVencimiento: "2026-10-20", damAnio: "2026" } });
  });

  it("compras NC 07 con modificado 50: lleva el código de aduana; con otro tipo lo descarta", () => {
    const base = { modFecha: "2026-09-01", modSerie: "118", modNumero: "123", modDam: "235" };
    expect(armarAlta("compras", "07", v({ ...base, modTipo: "50" }))).toEqual({
      ok: true,
      datos: { modificado: { fecha: "2026-09-01", tipo: "50", serie: "118", numero: "123", dam: "235" } },
    });
    expect(armarAlta("compras", "07", v({ ...base, modTipo: "01", modSerie: "f001" }))).toEqual({
      ok: true,
      datos: { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "123" } },
    });
  });

  it("documento modificado incompleto no se envía y lo explica", () => {
    const r = armarAlta("compras", "08", v({ modTipo: "01", modSerie: "F001" }));
    expect(r.ok).toBe(false);
  });

  it("ventas: nombre del cliente y modificado sin código de aduana", () => {
    expect(armarAlta("ventas", "01", v({ nombreContraparte: " CLIENTE DE PRUEBA SAC " }))).toEqual({
      ok: true,
      datos: { nombreContraparte: "CLIENTE DE PRUEBA SAC" },
    });
    const r = armarAlta("ventas", "07", v({ modFecha: "2026-09-01", modTipo: "50", modSerie: "F001", modNumero: "9", modDam: "235" }));
    expect(r).toEqual({ ok: true, datos: { modificado: { fecha: "2026-09-01", tipo: "50", serie: "F001", numero: "9" } } });
  });

  it("un valor inválido para el esquema de shared se rechaza con el campo", () => {
    const r = armarAlta("compras", "52", v({ damAnio: "1980" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.mensaje).toContain("Año de emisión de la DAM");
    const n = armarAlta("ventas", "01", v({ nombreContraparte: "A|B" }));
    expect(n.ok).toBe(false);
  });
});

describe("armarEdicion (mezcla por dato)", () => {
  const original = {
    car: "20700000011202610000001",
    fechaVencimiento: "2026-10-20",
    damAnio: "2025",
  };

  it("sin cambios devuelve null: nunca se envía {}", () => {
    expect(armarEdicion("52", original, valoresDesde(original))).toEqual({ ok: true, datos: null });
  });

  it("solo viaja lo que cambió y el CAR nunca", () => {
    const r = armarEdicion("52", original, { ...valoresDesde(original), fechaVencimiento: "2026-10-25" });
    expect(r).toEqual({ ok: true, datos: { fechaVencimiento: "2026-10-25" } });
  });

  it("borrar un dato que existía envía null", () => {
    const r = armarEdicion("52", original, { ...valoresDesde(original), fechaVencimiento: "", damAnio: "" });
    expect(r).toEqual({ ok: true, datos: { fechaVencimiento: null, damAnio: null } });
  });

  it("un dato que no existía y sigue vacío no viaja; agregarlo lo envía", () => {
    expect(armarEdicion("14", undefined, VALORES_DATOS_VACIOS)).toEqual({ ok: true, datos: null });
    expect(armarEdicion("14", undefined, v({ fechaVencimiento: "2026-11-05" }))).toEqual({
      ok: true,
      datos: { fechaVencimiento: "2026-11-05" },
    });
  });

  it("el documento modificado se reemplaza entero y vaciarlo envía null", () => {
    const conMod = { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "5" } };
    const nuevo = armarEdicion("07", conMod, { ...valoresDesde(conMod), modNumero: "6" });
    expect(nuevo).toEqual({ ok: true, datos: { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "6" } } });
    const borrado = armarEdicion("07", conMod, { ...valoresDesde(conMod), modFecha: "", modTipo: "", modSerie: "", modNumero: "" });
    expect(borrado).toEqual({ ok: true, datos: { modificado: null } });
  });

  it("los campos que el tipo no pide no se tocan aunque la compra los tenga", () => {
    expect(armarEdicion("01", original, VALORES_DATOS_VACIOS)).toEqual({ ok: true, datos: null });
  });
});

describe("armarEdicionVenta (043, T8b)", () => {
  it("lo que no cambió no viaja y lo vaciado va como null; sin cambios devuelve null (nunca {})", () => {
    const original = { fechaVencimiento: "2026-11-05", nombreContraparte: "CLIENTE DE PRUEBA" };
    expect(armarEdicionVenta("14", original, valoresDesde(original))).toEqual({ ok: true, datos: null });
    const sinVencimiento = { ...valoresDesde(original), fechaVencimiento: "" };
    expect(armarEdicionVenta("14", original, sinVencimiento)).toEqual({ ok: true, datos: { fechaVencimiento: null } });
  });

  it("el documento modificado se reemplaza entero o se borra con null; los campos que el tipo no pide no viajan", () => {
    const v = { ...VALORES_DATOS_VACIOS, modFecha: "2026-09-01", modTipo: "01", modSerie: "F001", modNumero: "9", fechaVencimiento: "2026-11-05" };
    expect(armarEdicionVenta("07", undefined, v)).toEqual({
      ok: true,
      datos: { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "9" } },
    });
    const original = { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "9" } };
    expect(armarEdicionVenta("07", original, VALORES_DATOS_VACIOS)).toEqual({ ok: true, datos: { modificado: null } });
  });

  it.each(["A|B", "A/B", "A\\B", "   "])("rechaza el nombre %j con el esquema de shared y señala el campo", (nombre) => {
    const r = armarEdicionVenta("01", undefined, { ...VALORES_DATOS_VACIOS, nombreContraparte: nombre });
    expect(r).toMatchObject({ ok: false, campos: ["nombreContraparte"] });
  });

  it("recorta el nombre; vacío borra el que existía", () => {
    expect(armarEdicionVenta("01", undefined, { ...VALORES_DATOS_VACIOS, nombreContraparte: "  ACME  " })).toEqual({
      ok: true,
      datos: { nombreContraparte: "ACME" },
    });
    expect(armarEdicionVenta("01", { nombreContraparte: "ACME" }, VALORES_DATOS_VACIOS)).toEqual({
      ok: true,
      datos: { nombreContraparte: null },
    });
  });
});
