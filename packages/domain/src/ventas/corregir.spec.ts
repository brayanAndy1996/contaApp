// Spec 059b · C1 (rojo). Corregir los 7 componentes de una venta en soles (R-7, R-8, R-11; CA-6, CA-7, CA-10, CA-12; casos
// reales boleta 291, mixta 21.48/1.61, redondeo USD y venta con ISC). Cifras calculadas a mano.
//
// Contrato que fija esta prueba para C2 (plan 059b, «Dominio»), exportado por el índice de `@contapp/domain`:
//   corregirVenta(venta: VentaCorregible, montos: MontosCorregirVenta): ResultadoCorreccionVenta
//   VentaCorregible = { tipo: string; moneda: "PEN" | "USD"; los 8 montos vigentes como cadenas }   (plana: una VentaFila de
//     `db` o una VentaLeidaPlana entran tal cual; las claves de más se ignoran y no se muta)
//   MontosCorregirVenta = los 7 componentes como cadenas (sin `total`)
//   { ok: true; montos: MontosVenta (8, con 2 decimales; total = suma de los 7); avisos: "nota_en_positivo"[] }
//   | { ok: false; rechazo: "montos_sin_confirmar" | "venta_sin_tipo_cambio" | "sin_cambios" | "fuera_de_rango" }
//   072 (corte 2, R-9): los dos primeros sustituyen a `venta_en_dolares`. «sin_cambios» compara los 8 montos con los vigentes.
//   «nota_en_positivo»: nota de crédito (07) que queda con montos positivos.
//   «venta_en_negativo» (P-10, C10b): comprobante que no es nota de crédito (07 u 87) y queda con algún monto menor que 0.
//   igvVentaCuadra(v: { tipo: string; fecha: string; baseGravada: string; igv: string; datosOficiales? }): boolean
//     (la regla de `prevalidar`: tasasIgvDe, ±0.01, con la fecha del documento modificado en una nota)
// Se lee por nombre del índice del paquete para que el typecheck no dependa de que ya exista.
import { describe, expect, it } from "vitest";
import {
  Money,
  calcularProrrata,
  erroresDeFilaVenta,
  resolverMes,
  resumirCambios,
  resumirVentas,
  ventaAFila,
  ventanaProrrata,
} from "../index";
import type { MontosVenta, ResumenCambiosVentas, VentaLeidaPlana } from "../index";
import * as Publico from "../index";
import { CABECERA_VENTAS, NUEVAS_EN_CERO, ventaLeida } from "../../tests/ayudas/filas-venta";
import type { MontosNuevos } from "../../tests/ayudas/filas-venta";
import { SIN_DESCUENTO } from "../../tests/ayudas/prorrata";

// 060 (R-6, cambia 059b): corregir exige los 12 componentes, así que `comp()` los da todos; los cinco nuevos en 0.00.
type Componentes = Record<"baseGravada" | "igv" | "exonerada" | "inafecta" | "isc" | "icbper" | "otros", string> & Partial<MontosNuevos>;
type Venta = MontosVenta & { readonly tipo: string; readonly moneda: "PEN" | "USD" };
type Resultado =
  | { readonly ok: true; readonly montos: MontosVenta; readonly avisos: readonly string[] }
  | { readonly ok: false; readonly rechazo: "montos_sin_confirmar" | "venta_sin_tipo_cambio" | "sin_cambios" | "fuera_de_rango" };
interface Cuadrable {
  readonly tipo: string;
  readonly fecha: string;
  readonly baseGravada: string;
  readonly igv: string;
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string; readonly tipo?: string; readonly serie?: string; readonly numero?: string } };
}

function exportada<T>(nombre: string): T {
  const f = (Publico as Record<string, unknown>)[nombre];
  if (typeof f !== "function") throw new Error(`@contapp/domain aun no exporta ${nombre} (implementacion pendiente, C2)`);
  return f as T;
}
const corregir = (v: Venta, m: Componentes): Resultado => exportada<(v: Venta, m: Componentes) => Resultado>("corregirVenta")(v, m);
const cuadra = (v: Cuadrable): boolean => exportada<(v: Cuadrable) => boolean>("igvVentaCuadra")(v);

function bien(v: Venta, m: Componentes): Extract<Resultado, { ok: true }> {
  const r = corregir(v, m);
  expect(r).toMatchObject({ ok: true });
  return r as Extract<Resultado, { ok: true }>;
}

const comp = (over: Partial<Componentes> = {}): Componentes => ({
  ...NUEVAS_EN_CERO,
  baseGravada: "0.00",
  igv: "0.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  ...over,
});

/** Venta guardada: total = suma de los componentes salvo que se dé (así se arma una que no cuadra). */
function venta(over: Partial<VentaLeidaPlana> & Partial<Componentes> = {}): VentaLeidaPlana {
  const montos = comp() as Record<string, string>;
  for (const c of Object.keys(montos)) montos[c] = (over as Partial<Record<string, string>>)[c] ?? (montos[c] as string);
  const total = over.total ?? Money.suma(Object.values(montos).map((x) => Money.desde(x, over.moneda ?? "PEN")), over.moneda ?? "PEN").toString();
  return ventaLeida({ ...over, ...montos, total });
}

const f10 = venta({ id: "f10", tipo: "01", serie: "F001", numero: "10", baseGravada: "1000.00", igv: "180.00" });
const f11 = venta({ id: "f11", tipo: "01", serie: "F001", numero: "11", baseGravada: "200.00", igv: "36.00" });
const f12 = venta({ id: "f12", tipo: "01", serie: "F001", numero: "12", baseGravada: "500.00", igv: "90.00" });
const b20 = venta({ id: "b20", tipo: "03", serie: "B001", numero: "20", exonerada: "300.00" });

// 060: la venta entera, con sus columnas nuevas (el resumen las suma todas).
const aResumen = (v: VentaLeidaPlana) => ({ ...v, clave: v.id });
const resumen = (vs: VentaLeidaPlana[]) => resumirVentas(vs.map(aResumen));
const cambios = (original: VentaLeidaPlana[], vigente: VentaLeidaPlana[]): ResumenCambiosVentas =>
  resumirCambios(original.map(ventaAFila), vigente.map(ventaAFila), CABECERA_VENTAS);

describe("CA-6: F001-12 a 550.00 + 99.00", () => {
  const corregida = (): VentaLeidaPlana => ({ ...f12, ...bien(f12, comp({ baseGravada: "550.00", igv: "99.00" })).montos });

  it("los 8 montos: total 649.00, sin avisos", () => {
    const r = bien(f12, comp({ baseGravada: "550.00", igv: "99.00" }));
    expect(r.montos).toEqual({ ...comp({ baseGravada: "550.00", igv: "99.00" }), total: "649.00" });
    expect(r.avisos).toEqual([]);
  });

  it("resumen 1750.00, 315.00 y 2365.00; 1 modificada; impacto +9.00", () => {
    const vigentes = [f10, f11, corregida(), b20];
    expect(resumen(vigentes).total).toMatchObject({ cantidad: 4, baseGravada: "1750.00", igv: "315.00", exonerada: "300.00", total: "2365.00" });
    const c = cambios([f10, f11, f12, b20], vigentes);
    expect([c.modificadas, c.excluidas, c.agregadas]).toEqual([1, 0, 0]);
    expect(c.impactoIgv.total.toString()).toBe("9.00");
  });

  it("la prorrata con los montos vigentes es 85.37 % (antes 85.00 %)", () => {
    const porcentaje = (vs: VentaLeidaPlana[]): string => {
      const t = resumen(vs).total;
      const meses = ventanaProrrata("202610").map((periodo) =>
        resolverMes({
          periodo,
          declaraciones: [],
          manual: null,
          sire: {
            pen:
              periodo === "202610"
                ? { ...SIN_DESCUENTO, baseGravada: t.baseGravada, exonerada: t.exonerada, inafecta: t.inafecta }
                : { ...SIN_DESCUENTO, baseGravada: "0.00", exonerada: "0.00", inafecta: "0.00" },
            usd: [],
          },
        }),
      );
      const r = calcularProrrata(meses);
      if (r.estado !== "calculado") throw new Error(`prorrata ${r.estado}`);
      return String(r.porcentaje);
    };
    expect(porcentaje([f10, f11, f12, b20])).toBe("85.00");
    expect(porcentaje([f10, f11, corregida(), b20])).toBe("85.37");
  });
});

describe("corregirVenta: total, sin cambios y total que no cuadraba", () => {
  it("el total es la suma de los 7, con ISC, ICBPER y otros", () => {
    const v = venta({ baseGravada: "100.00", igv: "18.00", isc: "5.00" });
    const r = bien(v, comp({ baseGravada: "100.00", igv: "18.00", exonerada: "0.10", inafecta: "0.20", isc: "7.00", icbper: "0.50", otros: "1.10" }));
    expect(r.montos.total).toBe("126.90");
  });

  it("devuelve 2 decimales aunque lleguen menos, y -0.00 sale como 0.00", () => {
    const r = bien(f12, comp({ baseGravada: "550", igv: "99.0", exonerada: "-0.00" }));
    expect(r.montos).toEqual({ ...comp({ baseGravada: "550.00", igv: "99.00" }), total: "649.00" });
  });

  it.each([
    ["iguales", comp({ baseGravada: "500.00", igv: "90.00" })],
    ["iguales con otra escritura", comp({ baseGravada: "500", igv: "90.0", otros: "-0.00" })],
  ])("los mismos montos (%s) son «sin_cambios»", (_n, m) => {
    expect(corregir(f12, m)).toEqual({ ok: false, rechazo: "sin_cambios" });
  });

  it("reenviar los mismos 7 cuando el total del SIRE no cuadraba SÍ es un cambio: total = suma", () => {
    const v = venta({ baseGravada: "100.00", igv: "18.00", total: "119.00" });
    const r = bien(v, comp({ baseGravada: "100.00", igv: "18.00" }));
    expect(r.montos.total).toBe("118.00");
  });

  it("redistribuir entre columnas con el mismo total es un cambio", () => {
    const r = bien(f12, comp({ baseGravada: "400.00", igv: "72.00", exonerada: "118.00" }));
    expect(r.montos).toMatchObject({ baseGravada: "400.00", igv: "72.00", exonerada: "118.00", total: "590.00" });
  });

  it("poner todo en 0.00 desde «Corregir» también vale", () => {
    expect(bien(f12, comp()).montos).toEqual({ ...comp(), total: "0.00" });
  });

  it("no muta la venta ni los montos, y admite las claves de más de una fila guardada", () => {
    const v = Object.freeze({ ...f12 });
    const m = Object.freeze(comp({ baseGravada: "550.00", igv: "99.00" }));
    expect(() => bien(v, m)).not.toThrow();
    expect(v).toEqual(f12);
  });
});

describe("corregirVenta: desborde de NUMERIC(14,2)", () => {
  const MAX = "999999999999.99";

  it("el máximo entra", () => {
    expect(bien(f12, comp({ exonerada: MAX })).montos.total).toBe(MAX);
  });

  it.each([
    ["positivo", comp({ baseGravada: MAX, igv: "0.01" })],
    ["negativo", comp({ baseGravada: `-${MAX}`, igv: "-0.01" })],
    ["de las siete columnas", comp({ baseGravada: MAX, igv: MAX, exonerada: MAX, inafecta: MAX, isc: MAX, icbper: MAX, otros: MAX })],
  ])("un total fuera de rango (%s) se rechaza sin lanzar", (_n, m) => {
    expect(corregir(f12, m)).toEqual({ ok: false, rechazo: "fuera_de_rango" });
  });
});

describe("notas de crédito (R-8)", () => {
  const nc = venta({ tipo: "07", serie: "FC01", numero: "1", baseGravada: "-200.00", igv: "-36.00" });

  it("en negativo: se corrige sin aviso", () => {
    const r = bien(nc, comp({ baseGravada: "-100.00", igv: "-18.00" }));
    expect(r.montos.total).toBe("-118.00");
    expect(r.avisos).toEqual([]);
  });

  it("en positivo: se guarda y avisa, sin bloquear", () => {
    const r = bien(nc, comp({ baseGravada: "100.00", igv: "18.00" }));
    expect(r.montos.total).toBe("118.00");
    expect(r.avisos).toEqual(["nota_en_positivo"]);
  });

  it("en 0.00 no avisa", () => {
    expect(bien(nc, comp()).avisos).toEqual([]);
  });

  it.each(["01", "03", "08"])("el tipo %s en positivo no avisa", (tipo) => {
    expect(bien(venta({ tipo, baseGravada: "200.00", igv: "36.00" }), comp({ baseGravada: "100.00", igv: "18.00" })).avisos).toEqual([]);
  });
});

describe("P-10: un comprobante que no es nota de crédito en negativo avisa, sin bloquear", () => {
  const de = (tipo: string, serie = "F001") => venta({ tipo, serie, baseGravada: "500.00", igv: "90.00" });
  const negativos = comp({ baseGravada: "-500.00", igv: "-90.00" });

  it.each([
    ["factura", "01", "F001"],
    ["boleta", "03", "B001"],
    ["nota de débito", "08", "FD01"],
  ])("%s (%s) con total negativo: se guarda y avisa", (_n, tipo, serie) => {
    const r = bien(de(tipo, serie), negativos);
    expect(r.montos).toEqual({ ...negativos, total: "-590.00" });
    expect(r.avisos).toEqual(["venta_en_negativo"]);
  });

  it.each(["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros"] as const)(
    "un solo componente negativo (%s) con total positivo: avisa",
    (columna) => {
      const todos = { baseGravada: "100.00", igv: "100.00", exonerada: "100.00", inafecta: "100.00", isc: "100.00", icbper: "100.00", otros: "100.00" };
      const r = bien(de("01"), comp({ ...todos, [columna]: "-0.01" }));
      expect(r.montos.total).toBe("599.99");
      expect(r.avisos).toEqual(["venta_en_negativo"]);
    },
  );

  it.each([
    ["boleta B001-291", "03", comp({ baseGravada: "-40.00", igv: "-7.20" }), "-47.20"],
    ["venta con ISC (San Juan)", "01", comp({ baseGravada: "100.00", igv: "18.00", isc: "-5.00" }), "113.00"],
    ["mixta 21.48 / 1.61", "01", comp({ baseGravada: "21.48", igv: "1.61", inafecta: "-12.51" }), "10.58"],
  ])("caso real %s: avisa", (_n, tipo, m, total) => {
    const r = bien(de(tipo), m);
    expect(r.montos.total).toBe(total);
    expect(r.avisos).toEqual(["venta_en_negativo"]);
  });

  it.each(["07", "87"])("la nota de crédito %s en negativo no avisa", (tipo) => {
    expect(bien(de(tipo, "FC01"), negativos).avisos).toEqual([]);
  });

  it("una nota de crédito con signos mezclados solo avisa `nota_en_positivo`", () => {
    expect(bien(de("07", "FC01"), comp({ baseGravada: "-100.00", otros: "1.00" })).avisos).toEqual(["nota_en_positivo"]);
  });

  it.each(["01", "03", "08"])("el tipo %s con todo en 0.00 o -0.00 no avisa", (tipo) => {
    expect(bien(de(tipo), comp()).avisos).toEqual([]);
    const menosCero = comp({ baseGravada: "-0.00", igv: "-0.00", exonerada: "-0.00", inafecta: "-0.00", isc: "-0.00", icbper: "-0.00", otros: "-0.00" });
    const r = bien(de(tipo), menosCero);
    expect(r.montos).toEqual({ ...comp(), total: "0.00" });
    expect(r.avisos).toEqual([]);
  });
});

// 072 (corte 2, R-9; cambia 059b R-11): una venta USD se corrige en soles. Solo se rechaza «por confirmar» (antes se confirma) o sin
// TC; `venta_en_dolares` desaparece. CA-13 está en `ventas-usd-072.spec.ts`.
describe("R-9 y redondeo USD: corregir una venta en dólares, en soles", () => {
  const usd = venta({ tipo: "01", serie: "F002", numero: "5", moneda: "USD", tipoCambio: "3.300", baseGravada: "0.50", igv: "0.10", total: "0.59" });

  it("la del SIRE que no cuadraba (0.50 + 0.10 con total 0.59) se corrige a 0.60 sin convertir nada", () => {
    const r = bien(usd, comp({ baseGravada: "0.50", igv: "0.10" }));
    expect(r.montos).toEqual({ ...comp({ baseGravada: "0.50", igv: "0.10" }), total: "0.60" });
  });
});

describe("CA-7: el IGV usa la tasa de la fecha y ±0.01", () => {
  const v = (igv: string, fecha = "2026-10-15", baseGravada = "550.00"): Cuadrable => ({ tipo: "01", fecha, baseGravada, igv });

  it.each([
    ["99.00", "2026-10-15", true],
    ["99.01", "2026-10-15", true],
    ["98.99", "2026-10-15", true],
    ["99.02", "2026-10-15", false],
    ["98.98", "2026-10-15", false],
    ["57.75", "2026-10-15", true],
    ["57.75", "2027-01-05", false],
    ["82.50", "2027-01-05", true],
    ["82.50", "2026-10-15", false],
    ["0.00", "2026-10-15", true],
  ])("base 550.00, IGV %s del %s → %s", (igv, fecha, esperado) => {
    expect(cuadra(v(igv, fecha))).toBe(esperado);
  });

  it("IGV sin base o de signo contrario no cuadra", () => {
    expect(cuadra(v("0.01", "2026-10-15", "0.00"))).toBe(false);
    expect(cuadra(v("-99.00"))).toBe(false);
  });

  it("una nota acepta la tasa del documento modificado", () => {
    const nota: Cuadrable = { tipo: "07", fecha: "2027-01-10", baseGravada: "-550.00", igv: "-57.75" };
    expect(cuadra({ ...nota, datosOficiales: { modificado: { fecha: "2026-12-15", tipo: "01", serie: "F001", numero: "9" } } })).toBe(true);
    expect(cuadra({ ...nota, datosOficiales: { modificado: { fecha: "2027-01-02", tipo: "01", serie: "F001", numero: "9" } } })).toBe(false);
  });

  it("es la misma decisión que la prevalidación, sobre la venta corregida", () => {
    for (const igv of ["99.01", "99.02"]) {
      const corregida: VentaLeidaPlana = { ...f12, ...bien(f12, comp({ baseGravada: "550.00", igv })).montos };
      const errores = erroresDeFilaVenta(CABECERA_VENTAS, ventaAFila(corregida)).filter((e) => e.codigo === "IGV");
      expect(errores).toHaveLength(cuadra(corregida) ? 0 : 1);
    }
  });
});

describe("CA-12: una boleta sin cliente que pasa de 590.00 a 708.00 pide el cliente (043)", () => {
  const boleta = venta({ tipo: "03", serie: "B001", numero: "21", baseGravada: "500.00", igv: "90.00" });

  it("antes no tiene errores; corregida, sí: el del cliente", () => {
    expect(erroresDeFilaVenta(CABECERA_VENTAS, ventaAFila(boleta))).toEqual([]);
    const r = bien(boleta, comp({ baseGravada: "600.00", igv: "108.00" }));
    expect(r.montos.total).toBe("708.00");
    const errores = erroresDeFilaVenta(CABECERA_VENTAS, ventaAFila({ ...boleta, ...r.montos }));
    expect(errores.map((e) => [e.codigo, e.campo])).toEqual([
      ["CAMPO_OBLIGATORIO", "docContraparte"],
      ["CAMPO_OBLIGATORIO", "tipoDocContraparte"],
      ["FALTA_NOMBRE_CLIENTE", "nombreContraparte"],
    ]);
  });
});

describe("casos reales", () => {
  it("boleta B001-291 agregada a mano: de 47.20 a 59.00", () => {
    const b291 = venta({ id: "b291", origen: "manual", serie: "B001", numero: "291", baseGravada: "40.00", igv: "7.20" });
    const r = bien(b291, comp({ baseGravada: "50.00", igv: "9.00" }));
    expect(r.montos.total).toBe("59.00");
    const c = cambios([], [{ ...b291, ...r.montos }]);
    expect([c.modificadas, c.agregadas]).toEqual([0, 1]);
    expect(c.impactoIgv.total.toString()).toBe("9.00");
  });

  it("mixta 21.48 / 1.61: no cuadra; corregida a 8.97 + 1.61 + 12.51 (= 23.09), sí", () => {
    const mixta = venta({ tipo: "01", serie: "F001", numero: "2056", fecha: "2026-10-05", baseGravada: "21.48", igv: "1.61" });
    expect(cuadra(mixta)).toBe(false);
    const r = bien(mixta, comp({ baseGravada: "8.97", igv: "1.61", inafecta: "12.51" }));
    expect(r.montos.total).toBe("23.09");
    expect(cuadra({ ...mixta, ...r.montos })).toBe(true);
  });

  it("venta con ISC (San Juan): corregir el ISC cambia el total y no el IGV", () => {
    const v = venta({ tipo: "01", serie: "F001", numero: "1040", baseGravada: "100.00", igv: "18.00", isc: "5.00" });
    const r = bien(v, comp({ baseGravada: "100.00", igv: "18.00", isc: "6.50" }));
    expect(r.montos).toMatchObject({ igv: "18.00", isc: "6.50", total: "124.50" });
  });
});
