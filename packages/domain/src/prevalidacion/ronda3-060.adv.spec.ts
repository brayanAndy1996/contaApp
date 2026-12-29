// Spec 060 · T26, ronda adversarial 3 (dominio): P-6 y P-7. Repartos al azar contra un cálculo aparte con enteros, medios céntimos, signos
// cruzados, sumas fuera de NUMERIC(14,2) y la fecha del comprobante modificado. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import { describe, expect, it } from "vitest";
import { corregirVenta, erroresDeFilaVenta, generarTxt, igvVentaCuadra, prepararArchivo, ventaAFila } from "../index";
import type { VentaLeidaPlana } from "../index";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { CEROS_DOCE, NC, leida, modifica } from "../../tests/ayudas/ventas-060";
import type { Componente } from "../../tests/ayudas/ventas-060";

const PERIODO = CAB_RVIE.periodo;
type Cuatro = readonly [base: bigint, igv: bigint, descuentoBase: bigint, descuentoIgv: bigint];

const texto = (c: bigint): string => {
  const s = (c < 0n ? -c : c).toString().padStart(3, "0");
  return `${c < 0n ? "-" : ""}${s.slice(0, -2)}.${s.slice(-2)}`;
};
const enCentimos = (s: string): bigint => BigInt(s.replace(".", ""));
const montos = ([b, i, db, di]: Cuatro, extra: Partial<Record<Componente, string>> = {}): Record<Componente, string> => ({
  ...CEROS_DOCE, baseGravada: texto(b), igv: texto(i), descuentoBase: texto(db), descuentoIgv: texto(di), ...extra,
});
/** La nota ya corregida a esos montos, con el total que cuadra. */
const nota = (m: Record<Componente, string>, over: Partial<VentaLeidaPlana> = {}): VentaLeidaPlana => ({
  ...NC, ...m, total: texto(Object.values(m).reduce((s, x) => s + enCentimos(x), 0n)), ...over,
});

/** Lo que dicen, de la misma nota, el previo, la vista previa de corregir y la señal de la grilla; y los avisos de P-7 de las dos partes. */
function veredicto(v: VentaLeidaPlana) {
  const fila = ventaAFila(v);
  const p = prepararArchivo({
    libro: "ventas", cabecera: CAB_RVIE, original: [ventaAFila({ ...v, excluida: false })], vigente: [fila], permitirProvisional: false,
  });
  const claves = (es: readonly { codigo: string; campo: string | null }[]): string[] => es.map((e) => `${e.codigo}:${e.campo}`).sort();
  const m = Object.fromEntries(Object.keys(CEROS_DOCE).map((c) => [c, v[c as Componente]])) as Record<Componente, string>;
  // Desde otros montos, para que no sea «sin cambios».
  const r = corregirVenta({ ...v, ...CEROS_DOCE, otros: "7.77", total: "7.77" }, m, PERIODO);
  if (!r.ok) throw new Error(r.rechazo);
  return {
    previo: claves(p.resultado.errores),
    vista: claves(erroresDeFilaVenta(CAB_RVIE, fila)),
    grillaCuadra: igvVentaCuadra(v, PERIODO),
    avisoPrevio: p.avisos.some((a) => a.codigo === "DESCUENTO_SIN_IGV"),
    avisoVista: r.avisos.includes("descuento_sin_igv"),
    generable: p.generable,
  };
}
const soloIgv = (es: string[]): string[] => es.filter((e) => e.startsWith("IGV:"));

/** Céntimos de base × tasa (por diez mil), al céntimo y con el medio hacia afuera. */
function porTasa(base: bigint, tasa: bigint): bigint {
  const n = (base < 0n ? -base : base) * tasa;
  const c = (n + 5_000n) / 10_000n;
  return base < 0n ? -c : c;
}
/** El criterio de la 053 escrito aparte: 0.00, o mismo signo y a ±0.01 de 18 % o 10.5 %. */
function cuadra(base: bigint, igv: bigint): boolean {
  if (igv === 0n) return true;
  if (base === 0n || base < 0n !== igv < 0n) return false;
  return [1_800n, 1_050n].some((t) => {
    const d = igv - porTasa(base, t);
    return d >= -1n && d <= 1n;
  });
}
function azar(semilla: number): (n: number) => number {
  let s = semilla >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    // Los bits altos: los bajos de este generador se repiten.
    return (s >>> 8) % n;
  };
}

describe("060 adv 3 · P-6: 3.000 repartos al azar de una nota de un periodo anterior", () => {
  it("previo, vista y grilla coinciden con el cálculo aparte sobre la suma, con cualquier signo", () => {
    const n = azar(60_003);
    const malos: unknown[] = [];
    let cuadran = 0;
    let cruzados = 0;
    for (let i = 0; i < 3_000; i++) {
      const base = -BigInt(1 + n(i % 3 === 0 ? 400 : 5_000_000));
      const igv = porTasa(base, n(2) === 0 ? 1_800n : 1_050n) + BigInt(n(5) - 2);
      // Un trozo de cada uno; uno de cada cuatro se pasa del total y deja signos cruzados.
      const cruza = n(4) === 0;
      const trozoB = cruza ? base - BigInt(n(9_000)) : -BigInt(n(Number(-base) + 1));
      const trozoI = cruza ? -igv : igv < 0n ? -BigInt(n(Number(-igv) + 1)) : 0n;
      const c: Cuatro = [base - trozoB, igv - trozoI, trozoB, trozoI];
      const v = veredicto(nota(montos(c)));
      const esperado = cuadra(base, igv);
      const positivo = c.some((x) => x > 0n);
      if (esperado) cuadran++;
      if (positivo) cruzados++;
      const bien =
        (soloIgv(v.previo).length === 0) === esperado &&
        soloIgv(v.previo).length <= 1 &&
        JSON.stringify(v.previo) === JSON.stringify(v.vista) &&
        v.grillaCuadra === esperado &&
        v.avisoPrevio === v.avisoVista &&
        // Con algún monto positivo nunca se genera, aunque la suma cuadre (H-043-8).
        v.generable === (esperado && !positivo) &&
        v.avisoPrevio === (trozoB !== 0n && igv === 0n);
      if (!bien) malos.push({ c: c.map(texto), esperado, ...v });
    }
    expect(malos.slice(0, 3)).toEqual([]);
    // La muestra ejercita los dos lados.
    expect(Math.min(cuadran, 3_000 - cuadran, cruzados)).toBeGreaterThan(300);
  });

  // Base −0.25 × 18 % = −0.045, que redondea a −0.05: valen −0.04 a −0.06. Cada parte por su cuenta daría −0.02 y −0.02.
  it.each<[string, Cuatro, boolean]>([
    ["-0.06, el borde", [-12n, -3n, -13n, -3n], true],
    ["-0.07, un céntimo más", [-12n, -4n, -13n, -3n], false],
    ["-0.02: cuadra con el 10.5 % (−0.03 ± 0.01)", [-12n, -1n, -13n, -1n], true],
    ["-0.01, un céntimo menos que el 10.5 %", [-12n, -1n, -13n, 0n], false],
  ])("medio céntimo en la suma: IGV %s", (_n, c, ok) => {
    const v = veredicto(nota(montos(c)));
    expect([v.previo, v.vista, v.grillaCuadra, v.generable]).toEqual(ok ? [[], [], true, true] : [["IGV:igv"], ["IGV:igv"], false, false]);
  });

  it("sumas de base e IGV fuera de NUMERIC(14,2) con el total dentro: error propio en las tres partes, nunca excepción ni línea", () => {
    const T = 99_999_999_999_999n;
    const m = montos([-T, -T, -T, -T], { exonerada: texto(T), inafecta: texto(T), exportacion: texto(T), otros: texto(T - 100n) });
    const v = veredicto(nota(m));
    expect(v.previo).toEqual(["IGV:igv", "PATRON:descuentoBase", "PATRON:descuentoIgv"]);
    expect([v.vista, v.grillaCuadra, v.generable]).toEqual([v.previo, false, false]);
    expect(() => generarTxt([ventaAFila(nota(m))], CAB_RVIE)).toThrow();
    // Con el IGV al 18 % exacto de la suma (−1999999999999.98 → −360000000000.00) la suma cuadra y el tope lo da solo la base.
    const w = veredicto(nota({ ...m, igv: "-180000000000.00", descuentoIgv: "-180000000000.00", exportacion: "360000000000.00", otros: "0.00" }));
    expect([w.previo, w.grillaCuadra]).toEqual([["PATRON:descuentoBase"], true]);
  });
});

describe("060 adv 3 · P-6 y P-7: la fecha del comprobante modificado", () => {
  // Base en su columna e IGV en el descuento: solo cuadra si la nota se mira por la suma.
  const CRUZADA = montos([-10_000n, 0n, 0n, -1_800n]);
  // Descuento de base con el IGV en su columna: solo avisa (y no cuadra) si se mira por partes.
  const SIN_DESCUENTO = montos([-10_000n, -3_600n, -10_000n, 0n]);

  it.each<[string, string, boolean]>([
    ["último día del periodo anterior", "2026-09-30", true],
    ["primer día del mismo periodo", "2026-10-01", false],
    ["posterior al periodo", "2026-11-02", false],
    ["mismo mes del año anterior", "2025-10-31", true],
    ["mes mayor del año anterior", "2025-12-31", true],
    ["mes menor del año siguiente", "2027-01-01", false],
    ["ausente", "", false],
    ["fuera del calendario", "2026-09-31", false],
  ])("%s (%s): las cuatro partes deciden igual", (_n, fecha, anterior) => {
    const datosOficiales = modifica(fecha);
    const a = veredicto(nota(CRUZADA, { datosOficiales }));
    const b = veredicto(nota(SIN_DESCUENTO, { datosOficiales }));
    expect([soloIgv(a.previo), soloIgv(a.vista), a.grillaCuadra]).toEqual(anterior ? [[], [], true] : [["IGV:descuentoIgv"], ["IGV:descuentoIgv"], false]);
    expect([b.grillaCuadra, b.avisoPrevio, b.avisoVista]).toEqual(anterior ? [true, false, false] : [false, true, true]);
    if (anterior) expect([a.generable, b.generable]).toEqual([true, true]);
  });

  it("sin datos oficiales en la fila (nota guardada antes de la 043): por partes en todas, sin lanzar", () => {
    const sin = { ...nota(CRUZADA) } as Partial<VentaLeidaPlana>;
    delete (sin as { datosOficiales?: unknown }).datosOficiales;
    expect(veredicto(sin as VentaLeidaPlana)).toMatchObject({ grillaCuadra: false, generable: false, avisoPrevio: false, avisoVista: false });
  });

  it("solo la nota de crédito: la de débito y la factura con la misma fecha anterior no compensan ni callan el aviso", () => {
    for (const tipo of ["01", "03", "08", "88"]) {
      const v = veredicto(leida({ ...nota(SIN_DESCUENTO), tipo }));
      expect([tipo, v.grillaCuadra, v.avisoPrevio, v.avisoVista]).toEqual([tipo, false, true, true]);
    }
    expect(veredicto(nota(SIN_DESCUENTO, { tipo: "87" }))).toMatchObject({ grillaCuadra: true, avisoPrevio: false, avisoVista: false, generable: true });
  });
});
