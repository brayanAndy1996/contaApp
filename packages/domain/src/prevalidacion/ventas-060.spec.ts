// Spec 060 · T1 (rojo). Prevalidación, cliente, IVAP e impacto con los doce componentes (R-1, R-2, R-4, R-5, R-7; CA-3,
// CA-4, CA-5; plan, «Dominio»), con el formato oficial RVIE. Contrato que fija la prueba para T3:
//   - descuento positivo: PATRON en `descuentoBase` / `descuentoIgv`, en cualquier tipo;
//   - IGV del descuento: error IGV en `descuentoIgv`; el de la base sigue en `igv`;
//   - exportación mayor que 0: campos 11 a 13 opcionales;
//   - previo: aviso IVAP_NO_CUADRA por fila, antes de SALTO_CORRELATIVIDAD, sin bloquear;
//   - impacto en IGV = IGV + descuento de IGV.
import { describe, expect, it } from "vitest";
import { ArchivoNoPrevalidadoError, generarTxt, prepararArchivo, prevalidar, resumirCambios, ventaAFila } from "../index";
import type { FilaReemplazoVenta, ResumenCambiosVentas, VentaLeidaPlana } from "../index";
import { CABECERA_VENTAS, comoExcluida } from "../../tests/ayudas/filas-venta";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { F1, F2, F3, NC, leida, modifica } from "../../tests/ayudas/ventas-060";

const prev = (...v: VentaLeidaPlana[]) => prevalidar(v.map(ventaAFila), { cabecera: CAB_RVIE });
const claves = (...v: VentaLeidaPlana[]): string[] => prev(...v).errores.map((e) => `${e.codigo}:${e.campo}`).sort();

/** Factura con cliente a partir de F1, con sus montos en 0.00 salvo los dados. */
const factura = (over: Parameters<typeof leida>[0]): VentaLeidaPlana => ({
  ...leida(over),
  tipo: "01", serie: "F001", numero: "1", fecha: "2026-10-01",
  tipoDocContraparte: F1.tipoDocContraparte, docContraparte: F1.docContraparte, datosOficiales: F1.datosOficiales!,
});

describe("060 · CA-4: lo que bloquea", () => {
  it("una factura con descuentos en negativo y sus dos IGV correctos es apta", () => {
    expect(claves(factura({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "1062.00" }))).toEqual([]);
  });

  it.each(["01", "03", "08", "07"])("un descuento positivo bloquea también en el tipo %s", (tipo) => {
    const v = factura({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "100.00", descuentoIgv: "18.00", total: "1298.00" });
    const nota = { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "99" }, nombreContraparte: "CLIENTE UNO SAC" };
    const errores = claves({ ...v, tipo, datosOficiales: tipo === "07" || tipo === "08" ? nota : v.datosOficiales! });
    expect(errores).toEqual(["PATRON:descuentoBase", "PATRON:descuentoIgv"]);
  });

  it("solo el descuento de base positivo da un único PATRON", () => {
    const v = factura({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "100.00", total: "1280.00" });
    expect(claves(v).filter((c) => c.startsWith("PATRON"))).toEqual(["PATRON:descuentoBase"]);
  });

  it.each([
    ["-18.00", "1062.00", []],
    ["-18.01", "1061.99", []],
    ["-18.02", "1061.98", ["IGV:descuentoIgv"]],
  ])("descuento de IGV %s sobre -100.00 → %j", (descuentoIgv, total, esperado) => {
    expect(claves(factura({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv, total }))).toEqual(esperado);
  });

  it("la base y el descuento se miran por separado, no la suma", () => {
    const v = factura({ baseGravada: "100.00", igv: "19.00", descuentoBase: "-50.00", descuentoIgv: "-10.00", total: "59.00" });
    expect(claves(v)).toEqual(["IGV:descuentoIgv", "IGV:igv"]);
  });

  it("la nota de periodo anterior con descuento de IGV que no cuadra también bloquea", () => {
    expect(claves({ ...NC, descuentoIgv: "-18.02", total: "-118.02" } as VentaLeidaPlana)).toEqual(["IGV:descuentoIgv"]);
  });

  it("un total que difiere en 0.01 bloquea con CUADRE contando los doce", () => {
    const v = factura({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv: "-18.00", exportacion: "5.00", baseIvap: "500.00", ivap: "20.00", total: "1587.01" });
    const r = prev(v);
    expect(r.errores.map((e) => e.codigo)).toEqual(["CUADRE"]);
    expect(r.errores[0]!.diferencia?.toString()).toBe("0.01");
    expect(claves({ ...v, total: "1587.00" })).toEqual([]);
  });

  it("el IVAP no es IGV: 500.00 de base IVAP con 20.00 es apta", () => {
    expect(claves(F3)).toEqual([]);
  });
});

describe("060 · R-3: la suma de los campos 16 y 18 fuera de rango es PATRON, no una excepción", () => {
  const max = "999999999999.99";
  const nota = (fechaModificado: string): VentaLeidaPlana => ({
    ...NC,
    baseGravada: `-${max}`, descuentoBase: `-${max}`, exonerada: max, inafecta: max, igv: "0.00", descuentoIgv: "0.00",
    total: "0.00", datosOficiales: modifica(fechaModificado),
  } as VentaLeidaPlana);

  it("campo 16 en una nota de un periodo anterior", () => {
    expect(claves(nota("2026-09-15"))).toEqual(["PATRON:descuentoBase"]);
    expect(() => generarTxt([ventaAFila(nota("2026-09-15"))], CAB_RVIE)).toThrow(ArchivoNoPrevalidadoError);
  });

  it("en una nota del periodo cada monto va en su campo y cabe", () => {
    expect(claves(nota("2026-10-01"))).toEqual([]);
  });

  it("campo 18: también PATRON, junto a los errores de IGV", () => {
    const v = { ...NC, igv: `-${max}`, descuentoIgv: `-${max}`, descuentoBase: "0.00", exonerada: max, inafecta: max, total: "0.00" } as VentaLeidaPlana;
    expect(claves(v)).toContain("PATRON:descuentoIgv");
  });
});

describe("060 · CA-5: con exportación no se exige el cliente", () => {
  it("F001-2 sin cliente es apta", () => {
    expect(claves(F2)).toEqual([]);
  });

  it("F001-1 sin cliente, no", () => {
    const sinCliente: VentaLeidaPlana = { ...F1, tipoDocContraparte: "", docContraparte: "-" };
    delete (sinCliente as { datosOficiales?: unknown }).datosOficiales;
    expect(claves(sinCliente)).toEqual(["CAMPO_OBLIGATORIO:docContraparte", "CAMPO_OBLIGATORIO:tipoDocContraparte", "FALTA_NOMBRE_CLIENTE:nombreContraparte"]);
  });

  it.each(["-2000.00", "0.00"])("una factura con exportación %s sin cliente sí lo pide", (exportacion) => {
    const v: VentaLeidaPlana = { ...F2, exportacion, total: exportacion } as VentaLeidaPlana;
    expect(claves(v)).toContain("FALTA_NOMBRE_CLIENTE:nombreContraparte");
  });

  it("una boleta de 700.00 o más con exportación tampoco lo pide", () => {
    const boleta = { ...F2, tipo: "03", serie: "B001" };
    expect(claves(boleta)).toEqual([]);
  });
});

describe("060 · P-5: aviso IVAP_NO_CUADRA en el previo, sin bloquear", () => {
  const preparar = (vs: VentaLeidaPlana[]) => {
    const filas = vs.map(ventaAFila);
    return prepararArchivo({ libro: "ventas", cabecera: CAB_RVIE, original: filas, vigente: filas, permitirProvisional: false });
  };
  const conIvap = (ivap: string, total: string): VentaLeidaPlana => ({ ...F3, ivap, total } as VentaLeidaPlana);

  it.each([
    ["20.00", "520.00"],
    ["20.01", "520.01"],
    ["19.99", "519.99"],
  ])("IVAP %s: sin aviso y generable", (ivap, total) => {
    const p = preparar([conIvap(ivap, total)]);
    expect(p).toMatchObject({ generable: true, motivo: null, avisos: [] });
  });

  it.each([
    ["20.02", "520.02"],
    ["19.98", "519.98"],
  ])("IVAP %s: un aviso con el id de la fila, y sigue generable", (ivap, total) => {
    const p = preparar([conIvap(ivap, total)]);
    expect(p.generable).toBe(true);
    expect(p.avisos.map((a) => [a.codigo, a.filaId])).toEqual([["IVAP_NO_CUADRA", "f3"]]);
    expect(p.avisos[0]!.explicacion.length).toBeGreaterThan(0);
  });

  it("va antes que los saltos de correlatividad (boleta 291 ausente)", () => {
    const boleta = (numero: string): VentaLeidaPlana => leida({ id: `b${numero}`, tipo: "03", serie: "B001", numero, baseGravada: "100.00", igv: "18.00", total: "118.00" });
    const p = preparar([boleta("290"), boleta("292"), conIvap("20.02", "520.02")]);
    expect(p.avisos.map((a) => a.codigo as string)).toEqual(["IVAP_NO_CUADRA", "SALTO_CORRELATIVIDAD"]);
    expect(p.avisos[1]!.explicacion).toContain("B001-291");
  });
});

describe("060 · CA-3 y R-7: cambios e impacto en IGV", () => {
  const cambios = (o: FilaReemplazoVenta[], v: FilaReemplazoVenta[]): ResumenCambiosVentas => resumirCambios(o, v, CABECERA_VENTAS);
  const par = (antes: VentaLeidaPlana, despues: VentaLeidaPlana) => cambios([ventaAFila(antes)], [ventaAFila(despues)]);

  it("F001-2 corregida a 2500.00: 1 modificada, impacto 0.00", () => {
    const r = par(F2, { ...F2, exportacion: "2500.00", total: "2500.00" } as VentaLeidaPlana);
    expect([r.modificadas, r.impactoIgv.total.toString()]).toEqual([1, "0.00"]);
  });

  it("devuelta a 2000.00: 0 modificadas", () => {
    expect(par(F2, F2).modificadas).toBe(0);
  });

  it("mover un monto de columna con el mismo total es una modificación", () => {
    const r = par(F2, { ...F2, exportacion: "0.00", baseIvap: "2000.00" } as VentaLeidaPlana);
    expect(r.modificadas).toBe(1);
  });

  it("corregir el descuento de IGV cambia el impacto: -18.00 a -9.00 da +9.00", () => {
    const r = par(NC, { ...NC, descuentoBase: "-50.00", descuentoIgv: "-9.00", total: "-59.00" } as VentaLeidaPlana);
    expect([r.modificadas, r.impactoIgv.total.toString()]).toEqual([1, "9.00"]);
  });

  it("excluir la nota con descuentos devuelve su IGV: +18.00", () => {
    const fila = ventaAFila(NC);
    expect(cambios([fila], [comoExcluida(fila)]).impactoIgv.total.toString()).toBe("18.00");
  });

  it("escrita a mano en base o en descuento, el impacto es el mismo", () => {
    const aMano = { ...NC, baseGravada: "-100.00", igv: "-18.00", descuentoBase: "0.00", descuentoIgv: "0.00" } as VentaLeidaPlana;
    const r = par(NC, aMano);
    expect([r.modificadas, r.impactoIgv.total.toString()]).toEqual([1, "0.00"]);
  });

  it("USD: IGV y descuento se convierten cada uno (0.50 - 0.13 = 0.37)", () => {
    const usd = leida({ id: "u", origen: "manual", moneda: "USD", tipoCambio: "3.300", baseGravada: "0.83", igv: "0.15", descuentoBase: "-0.22", descuentoIgv: "-0.04", total: "0.72" });
    const r = cambios([], [ventaAFila(usd)]);
    expect(r.impactoIgv.total.toString()).toBe("0.37");
  });
});
