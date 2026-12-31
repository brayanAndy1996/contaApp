// Spec 060 · T1 (rojo). Adaptador, huella y previo con las columnas nuevas (plan, «Lo anterior queda idéntico» y
// «Consumidores»; CA-1, CA-3). Lo congelado de un periodo sin ellas está en `huella-congelada-060.spec.ts`.
import { describe, expect, it } from "vitest";
import { canonHuella, notasDeVentas, prepararArchivo, ventaAFila } from "../index";
import type { FilaReemplazoVenta, VentaLeidaPlana } from "../index";
import { COLUMNAS_NUEVAS } from "../../tests/ayudas/filas-venta";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { CA1, DOCE, DOCE_DISTINTOS, F2, NC, TOTAL_DOCE, col, leida } from "../../tests/ayudas/ventas-060";

const FORMATO = { id: "RVIE-ANEXO3", version: "anexo3-rs112-2021", oficial: true };
const canon = (v: VentaLeidaPlana): string => {
  const filas = [ventaAFila(v)];
  return canonHuella({ cabecera: CAB_RVIE, formato: FORMATO, original: filas, vigente: filas });
};

describe("060 · ventaAFila lleva los doce componentes", () => {
  it.each([
    ["PEN", null],
    ["USD", "3.300"],
  ] as const)("cada uno en su columna, en %s", (moneda, tipoCambio) => {
    // 072 (R-6): montos en dólares solo en una agregada sin confirmar; los del SIRE con TC ya están en soles.
    const fila = ventaAFila(leida({ ...DOCE_DISTINTOS, total: TOTAL_DOCE, origen: "manual", moneda, tipoCambio }));
    for (const c of [...DOCE, "total"] as const) {
      const m = (fila.montos as unknown as Record<string, { moneda: string }>)[c];
      expect(m?.moneda, c).toBe(moneda);
      expect(col(fila.montos, c), c).toBe(c === "total" ? TOTAL_DOCE : DOCE_DISTINTOS[c]);
    }
  });
});

describe("060 · huella «h2» con columnas nuevas", () => {
  const cero = leida({ tipo: "01", serie: "F001", numero: "1", total: "100.00", otros: "100.00" });

  it.each(COLUMNAS_NUEVAS)("%s distinta de 0.00 cambia la huella", (c) => {
    expect(canon({ ...cero, [c]: "0.01" })).not.toBe(canon(cero));
    expect(canon({ ...cero, [c]: "0.01" })).toMatch(/^h2/);
  });

  it("el mismo valor en columnas distintas da huellas distintas (las trece sin colisión)", () => {
    const vacia = leida({ tipo: "01", serie: "F001", numero: "1", total: "0.00" });
    const todas = DOCE.map((c) => canon({ ...vacia, [c]: "7.00" }));
    expect(new Set(todas).size).toBe(DOCE.length);
  });

  it("intercambiar dos columnas nuevas cambia la huella", () => {
    const a = { ...cero, exportacion: "1.00", baseIvap: "2.00" } as VentaLeidaPlana;
    const b = { ...cero, exportacion: "2.00", baseIvap: "1.00" } as VentaLeidaPlana;
    expect(canon(a)).not.toBe(canon(b));
  });
});

describe("060 · previo de CA-1 y CA-3", () => {
  const preparar = (original: readonly VentaLeidaPlana[], vigente: readonly VentaLeidaPlana[]) =>
    prepararArchivo({
      libro: "ventas", cabecera: CAB_RVIE, original: original.map(ventaAFila), vigente: vigente.map(ventaAFila), permitirProvisional: false,
    });
  const sustituir = (nueva: VentaLeidaPlana) => CA1.map((v) => (v.id === nueva.id ? nueva : v));

  it("las cinco ventas son generables, sin cambios ni avisos", () => {
    const p = preparar(CA1, CA1);
    expect(p.resultado.errores).toEqual([]);
    expect(p).toMatchObject({ generable: true, motivo: null, avisos: [] });
    expect(p.resumen).toMatchObject({ modificadas: 0, excluidas: 0, agregadas: 0 });
    expect(p.resumen.impactoIgv.total.toString()).toBe("0.00");
  });

  it("corregir F001-2 a 2500.00 cuenta 1 y cambia la huella; volver al original la devuelve", () => {
    const sin = preparar(CA1, CA1);
    const corregida = preparar(CA1, sustituir({ ...F2, exportacion: "2500.00", total: "2500.00" } as VentaLeidaPlana));
    expect(corregida.resumen).toMatchObject({ modificadas: 1 });
    expect(corregida.resumen.impactoIgv.total.toString()).toBe("0.00");
    expect(corregida.canon).not.toBe(sin.canon);
    expect(preparar(CA1, sustituir(F2)).canon).toBe(sin.canon);
  });
});

describe("060 · P-8 (059b) con las columnas nuevas: una nota solo en 0.00 no empareja", () => {
  it("una nota cuyos montos nuevos se anulan sigue emparejada con su venta", () => {
    const venta = leida({ id: "v", tipo: "01", serie: "F001", numero: "99", exportacion: "200.00", total: "200.00" });
    const nota = { ...NC, descuentoBase: "0.00", descuentoIgv: "0.00", exportacion: "-200.00", baseIvap: "200.00", total: "0.00" } as VentaLeidaPlana;
    const filas: FilaReemplazoVenta[] = [ventaAFila(venta), ventaAFila(nota)];
    expect(notasDeVentas(filas)).toEqual([{ notaId: "nc", ventaId: "v" }]);
  });
});
