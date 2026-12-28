// Spec 060 · T3. Lo que se aclaró al implementar y T1 no cubre: IGV de ventas estimado en el dominio (R-7), IVAP 0.00 con base e IVAP de una
// excluida (P-5), y la fecha guardada frente a una nota repetida en lo recibido (R-3).
import { describe, expect, it } from "vitest";
import { corregirVenta, estimarIgv, notaEquivalente, planificarComplemento, porcentajeProrrata, prepararArchivo, ventaAFila } from "../index";
import type { EntradaIgvEstimado, VentaLeidaPlana } from "../index";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { pen } from "../../tests/ayudas/prorrata";
import { CEROS_DOCE, F3 } from "../../tests/ayudas/ventas-060";

describe("060 · R-7: estimarIgv suma el descuento de IGV de las ventas", () => {
  const entrada: EntradaIgvEstimado = {
    igvVentas: pen("180.00"), igvDg: pen("62.00"), igvDgng: pen("0.00"), igvDng: pen("0.00"), prorrata: porcentajeProrrata(pen("1.00"), pen("1.00")),
  };

  it("CA-1: 180.00 y -18.00 dan 162.00, y el resultado parte de ahí", () => {
    const r = estimarIgv({ ...entrada, descuentoIgvVentas: pen("-18.00") });
    expect([r.igvVentas, r.resultado].map(String)).toEqual(["162.00", "100.00"]);
    expect(String(estimarIgv(entrada).igvVentas)).toBe("180.00");
  });

  it("un descuento que no es Money lanza", () => {
    expect(() => estimarIgv({ ...entrada, descuentoIgvVentas: "-18.00" as never })).toThrow();
  });
});

describe("060 · P-5: IVAP 0.00 con base, y una fila excluida", () => {
  const sinIvap: VentaLeidaPlana = { ...F3, ivap: "0.00", total: "500.00" };
  const avisos = (v: VentaLeidaPlana) =>
    prepararArchivo({
      libro: "ventas", cabecera: CAB_RVIE, original: [ventaAFila({ ...v, excluida: false })], vigente: [ventaAFila(v)], permitirProvisional: false,
    }).avisos.map((a) => a.codigo);

  it("IVAP 0.00 con base 500.00 avisa al corregir y en el previo", () => {
    expect(corregirVenta(F3, { ...CEROS_DOCE, baseIvap: "500.00" })).toMatchObject({ ok: true, avisos: ["ivap_no_cuadra"] });
    expect(avisos(sinIvap)).toEqual(["IVAP_NO_CUADRA"]);
  });

  it("una excluida no avisa del IVAP, como tampoco de su nota", () => {
    expect(avisos({ ...sinIvap, excluida: true })).not.toContain("IVAP_NO_CUADRA");
  });
});

describe("060 · R-3: nota repetida en lo recibido", () => {
  it("la fecha guardada decide también en la segunda aparición", () => {
    const clave = "07|FC01|1";
    const enBase = { baseGravada: "-100.00", igv: "-18.00" };
    const enDescuento = { baseGravada: "0.00", igv: "0.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" };
    const plan = (modFecha: string) =>
      planificarComplemento(
        [{ clave, origen: "sire", campos: enBase, modFecha }],
        [{ clave, campos: enBase }, { clave, campos: enDescuento }],
        notaEquivalente("202610"),
      );
    expect(plan("2026-09-15")).toMatchObject({ iguales: 2, distintas: [] });
    expect(plan("2026-10-01")).toMatchObject({ iguales: 1, distintas: [{ campos: ["baseGravada", "descuentoBase", "descuentoIgv", "igv"] }] });
  });
});
