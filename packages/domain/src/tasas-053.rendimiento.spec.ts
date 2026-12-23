// Spec 053 · CA-10 (RNF-033): 5.000 comprobantes con tasas de distintas fechas en menos de 3 s.
import { describe, expect, it } from "vitest";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import { prevalidar } from "./prevalidacion/index";
import { CABECERA, ctxBase, filaReemplazo } from "../tests/ayudas/filas-reemplazo";

const CASOS = [
  ["2025-10-05", "10.00"],
  ["2026-10-05", "10.50"],
  ["2027-10-05", "15.00"],
  ["2027-10-05", "18.00"],
] as const;

describe("CA-10 · rendimiento", () => {
  it("5.000 compras con reglas: aptas y en menos de 3 s", () => {
    const filas = Array.from({ length: 5_000 }, (_, i) => {
      const [fechaEmision, igv] = CASOS[i % CASOS.length]!;
      return filaReemplazo({ biDg: "100.00", igvDg: igv }, {
        id: `f${i}`,
        fechaEmision,
        comprobante: { tipo: "01", serie: "F001", numero: String(i + 1) },
      });
    });
    const inicio = Date.now();
    const r = prevalidar(filas, {
      registro: REGISTRO_PROVISIONAL,
      cabecera: { ...CABECERA, periodo: "202712" },
      reglas: ctxBase(),
    });
    const ms = Date.now() - inicio;
    expect(r.errores).toEqual([]);
    expect(ms).toBeLessThan(3_000);
  });
});
