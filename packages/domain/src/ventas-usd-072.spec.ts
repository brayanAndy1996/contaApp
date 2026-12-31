// Spec 072, corte 2 · B1 (rojo). Ventas en dólares en el dominio: CA-10 a CA-14, casos reales (redondeo USD, boleta), IVAP, los
// doce componentes, huella y la propiedad «el TC de una venta del SIRE no altera ningún total». Contratos (plan-corte2, «Entrega B ·
// Dominio»): `VentaLeidaPlana`, `VentaCorregible`, `FilaResumenVenta` y `FilaUsdSire` con `origen` y `monedaMontos`;
// `FilaReemplazoVenta.moneda` (la del documento); error `MONTOS_POR_CONFIRMAR` también en ventas; aviso `usd_por_confirmar`; rechazos
// de corregir `montos_sin_confirmar` y `venta_sin_tipo_cambio`. Las filas `usdEnSoles` (agregadas con marca) están en soles sin
// depender de P-1; P-1 se prueba en `ventas/moneda-montos.spec.ts`. Cifras inventadas; RUC sintéticos.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  calcularProrrata, canonHuella, corregirVenta, generarTxt, igvVentaCuadra, prepararArchivo, prevalidar, resolverMes, resumirCambios,
  resumirVentas, ventaAFila, ventanaProrrata,
} from "./index";
import type { MontosCorregirVenta, VentaLeidaPlana } from "./index";
import { NUM_RUNS, SEMILLA, centavosAString } from "../tests/ayudas/comprobante";
import { CAB_RVIE } from "../tests/ayudas/oficial";
import { lineasCrlf } from "../tests/ayudas/filas-reemplazo";
import { DOCE, DOCE_DISTINTOS, TOTAL_DOCE, col } from "../tests/ayudas/ventas-060";
import { PEN_CERO, aCentimos, aTexto } from "../tests/ayudas/prorrata";
import {
  componentesDe, conClave, montosDeVenta, usdAntigua, usdEnSoles, usdSire, ventaEnSoles, ventaPorConfirmar,
} from "../tests/ayudas/ventas-usd";
import { ventaLeida } from "../tests/ayudas/filas-venta";
import type { VentaLeidaPrueba } from "../tests/ayudas/filas-venta";

const EJEMPLO = { baseGravada: "375.00", igv: "67.50" } as const;
const CIEN = { baseGravada: "100.00", igv: "18.00" } as const;

const prev = (v: VentaLeidaPlana) => prevalidar([ventaAFila(v)], { cabecera: CAB_RVIE });
const codigos = (v: VentaLeidaPlana): string[] => prev(v).errores.map((e) => e.codigo).sort();
/** Campos de la línea oficial del RVIE: el campo n es el índice n − 1. */
const linea = (v: VentaLeidaPlana): string[] => lineasCrlf(generarTxt([ventaAFila(v)], CAB_RVIE).bytes)[0]!.split("|");
/** Base gravada, IGV, total, moneda y tipo de cambio de la línea. */
const cifrasLinea = (v: VentaLeidaPlana): string[] => {
  const l = linea(v);
  return [l[14]!, l[16]!, l[25]!, l[26]!, l[27]!];
};
const resumen = (...vs: VentaLeidaPlana[]) => resumirVentas(vs.map(conClave));
const tres = (vs: VentaLeidaPlana[]) => {
  const t = resumen(...vs).total;
  return [t.baseGravada, t.igv, t.total];
};
const cambios = (original: VentaLeidaPlana[], vigente: VentaLeidaPlana[]) =>
  resumirCambios(original.map(ventaAFila), vigente.map(ventaAFila), CAB_RVIE);
const previo = (original: VentaLeidaPlana[], vigente: VentaLeidaPlana[]) =>
  prepararArchivo({
    libro: "ventas", cabecera: CAB_RVIE, original: original.map(ventaAFila), vigente: vigente.map(ventaAFila), permitirProvisional: false,
  });
const huella = (v: VentaLeidaPlana): string =>
  canonHuella({ cabecera: CAB_RVIE, formato: { id: "x", version: "1", oficial: true }, original: [], vigente: [ventaAFila(v)] });

/** La fila USD que recibe la prorrata: una a una, con su origen y su marca. */
const filaProrrata = (v: VentaLeidaPrueba) => ({
  moneda: v.moneda, tipoCambio: v.tipoCambio, origen: v.origen, monedaMontos: v.monedaMontos,
  baseGravada: v.baseGravada, descuentoBase: v.descuentoBase, exonerada: v.exonerada, inafecta: v.inafecta,
});
const mes = (periodo: string, usd: VentaLeidaPrueba[], pen: Partial<typeof PEN_CERO> = {}) =>
  resolverMes({
    periodo, declaraciones: [], manual: null, sire: { pen: { ...PEN_CERO, ...pen }, usd: usd.map(filaProrrata) },
  });

describe("CA-10 · venta del SIRE en USD de 375.00 + 67.50, TC 3.750, con una exonerada de 125.00", () => {
  const usd = usdSire(EJEMPLO);
  const exonerada = ventaLeida({ id: "exo", baseGravada: "0.00", igv: "0.00", exonerada: "125.00", total: "125.00" });

  it("la fila lleva la moneda del documento (USD y 3.750) y los montos en soles", () => {
    const f = ventaAFila(usd) as ReturnType<typeof ventaAFila> & { readonly moneda?: string };
    expect([f.moneda, f.tipoCambio, f.montos.total.moneda, f.montos.total.toString()]).toEqual(["USD", "3.750", "PEN", "442.50"]);
  });

  it("suma 375.00, 67.50 y 442.50 (no 1406.25, 253.13 y 1659.38) y no avisa nada", () => {
    const r = resumen(usd, exonerada);
    expect(r.porTipo.find((t) => t.tipo === "01")).toMatchObject({ baseGravada: "375.00", igv: "67.50", total: "442.50" });
    expect(r.total).toMatchObject({ cantidad: 2, igv: "67.50", exonerada: "125.00", total: "567.50" });
    expect([r.avisos, r.sinConvertir]).toEqual([[], []]);
  });

  it("el coeficiente es 75.00 %, con los otros 11 meses en 0.00", () => {
    const meses = ventanaProrrata("202610").map((p) => (p === "202610" ? mes(p, [usd], { exonerada: "125.00" }) : mes(p, [])));
    const r = calcularProrrata(meses);
    if (r.estado !== "calculado") throw new Error(`prorrata ${r.estado}`);
    expect(String(r.porcentaje)).toBe("75.00");
    expect(meses.at(-1)!.avisos).toEqual(["sire_sin_exportaciones"]);
  });

  it("excluirla da impacto -67.50 (no -253.13)", () => {
    expect(cambios([usd], [{ ...usd, excluida: true }]).impactoIgv.total.toString()).toBe("-67.50");
  });

  it("su línea del archivo lleva los mismos montos, USD y 3.750, y es apta", () => {
    expect(prev(usd).errores).toEqual([]);
    expect(cifrasLinea(usd)).toEqual(["375.00", "67.50", "442.50", "USD", "3.750"]);
  });

  /** Boleta al consumidor final, en dólares, con el total en soles. */
  const boleta = (base: typeof usdSire, baseGravada: string, igv: string): VentaLeidaPlana =>
    base({ tipo: "03", serie: "B001", baseGravada, igv, tipoDocContraparte: "", docContraparte: "-", datosOficiales: {} });

  describe.each([["del SIRE", usdSire], ["agregada en soles", usdEnSoles]] as const)("boleta USD %s: el umbral se mira en soles", (_n, base) => {
    it.each([["375.00", "67.50"], ["593.21", "106.78"]])("%s + %s (menos de 700.00) no exige cliente", (b, i) => {
      expect(codigos(boleta(base, b, i))).toEqual([]);
    });

    it("de 700.00 (593.22 + 106.78), sí", () => {
      expect(codigos(boleta(base, "593.22", "106.78"))).toContain("FALTA_NOMBRE_CLIENTE");
    });
  });
});

describe("CA-11 · alta de US$ 100.03 + 18.01 con TC 3.750", () => {
  const dolares = usdAntigua({ baseGravada: "100.03", igv: "18.01" });
  const alta = (): VentaLeidaPrueba => ({
    ...dolares, ...ventaEnSoles(montosDeVenta(dolares), dolares), monedaMontos: "PEN",
  });

  it("guarda y escribe 375.11, 67.54 y 442.65 con USD y 3.750, sin convertir otra vez", () => {
    const v = alta();
    expect(cifrasLinea(v)).toEqual(["375.11", "67.54", "442.65", "USD", "3.750"]);
    expect(prev(v).errores).toEqual([]);
    expect(tres([v])).toEqual(["375.11", "67.54", "442.65"]);
    expect(resumen(v).avisos).toEqual([]);
    expect(cambios([], [v]).impactoIgv.total.toString()).toBe("67.54");
  });
});

describe("CA-12 · agregada antigua de 100.00 + 18.00 con TC 3.750", () => {
  const antigua = usdAntigua(CIEN);
  const convertida = (): VentaLeidaPrueba => ({ ...antigua, ...ventaEnSoles(montosDeVenta(antigua), antigua), monedaMontos: "PEN" });
  const yaEnSoles: VentaLeidaPrueba = { ...antigua, monedaMontos: "PEN" };

  it("queda por confirmar: el previo no es apto y lo dice sin hablar de compras", () => {
    const r = prev(antigua);
    expect(r.apto).toBe(false);
    expect(r.errores.map((e) => [e.filaId, e.codigo])).toEqual([["antigua", "MONTOS_POR_CONFIRMAR"]]);
    expect(r.errores[0]!.explicacion).not.toMatch(/compra/i);
    expect(previo([], [antigua])).toMatchObject({ generable: false, motivo: "prevalidacion_fallida" });
  });

  it("mientras tanto el resumen la convierte y avisa `usd_por_confirmar`", () => {
    expect(tres([antigua])).toEqual(["375.00", "67.50", "442.50"]);
    expect(resumen(antigua).avisos).toEqual(["usd_por_confirmar"]);
  });

  it("y la prorrata también", () => {
    const m = mes("202610", [antigua]);
    expect(String(m.gravadas)).toBe("375.00");
    expect(m.avisos).toEqual(["sire_sin_exportaciones", "usd_por_confirmar"]);
  });

  it("«Convertir»: 375.00 + 67.50, apta, sin aviso y sin nada que confirmar", () => {
    const v = convertida();
    expect(ventaPorConfirmar(v)).toBe(false);
    expect(prev(v).errores).toEqual([]);
    expect(tres([v])).toEqual(["375.00", "67.50", "442.50"]);
    expect(resumen(v).avisos).toEqual([]);
    expect(mes("202610", [v]).avisos).toEqual(["sire_sin_exportaciones"]);
  });

  it("«Ya están en soles»: 100.00 + 18.00 y apta", () => {
    expect(prev(yaEnSoles).errores).toEqual([]);
    expect(tres([yaEnSoles])).toEqual(["100.00", "18.00", "118.00"]);
    expect(cifrasLinea(yaEnSoles)).toEqual(["100.00", "18.00", "118.00", "USD", "3.750"]);
    expect(String(mes("202610", [yaEnSoles]).gravadas)).toBe("100.00");
  });

  it("confirmar cambia la huella aunque los números sean los mismos (un previo abierto no vale)", () => {
    expect(huella(yaEnSoles)).not.toBe(huella(antigua));
  });

  it("volver al original (sin marca) la deja otra vez por confirmar", () => {
    const vuelta: VentaLeidaPrueba = { ...convertida(), ...montosDeVenta(antigua), monedaMontos: null };
    expect(ventaPorConfirmar(vuelta)).toBe(true);
    expect(codigos(vuelta)).toEqual(["MONTOS_POR_CONFIRMAR"]);
  });

  it("en 0.00 no bloquea ni avisa", () => {
    const cero = usdAntigua();
    expect(prev(cero).errores).toEqual([]);
    expect(resumen(cero).avisos).toEqual([]);
  });

  it("sin tipo de cambio no se suma: además de por confirmar, USD_SIN_TC", () => {
    const sinTc = usdAntigua({ ...CIEN, tipoCambio: null });
    expect(codigos(sinTc)).toContain("USD_SIN_TC");
    expect(resumen(sinTc).sinConvertir).toEqual([{ clave: "01|F001|2", moneda: "USD" }]);
  });

  it("una del SIRE sin tipo de cambio sigue como hoy: USD_SIN_TC, no «por confirmar», y no suma", () => {
    const sinTc = usdSire({ ...CIEN, tipoCambio: null });
    expect(codigos(sinTc)).toEqual(["USD_SIN_TC"]);
    expect(resumen(sinTc).avisos).toEqual(["usd_sin_tipo_cambio"]);
    expect(cambios([sinTc], [sinTc]).filasSinConvertir).toEqual(["sire"]);
  });

  it("junto a una del SIRE sin TC salen los dos avisos", () => {
    const r = resumen(antigua, usdSire({ ...CIEN, tipoCambio: null }));
    expect([...r.avisos].sort()).toEqual(["usd_por_confirmar", "usd_sin_tipo_cambio"]);
  });
});

describe("CA-13 · corregir una venta en dólares, en soles (R-9)", () => {
  const original = usdSire(EJEMPLO);
  const nuevos = { ...componentesDe(original), baseGravada: "370.00", igv: "66.60" };
  const corregir = (v: VentaLeidaPlana, m: Record<string, string>) => corregirVenta(v, m as unknown as MontosCorregirVenta, "202610");
  const corregida = (): VentaLeidaPrueba => {
    const r = corregir(original, nuevos);
    if (!r.ok) throw new Error(`rechazo ${r.rechazo}`);
    return { ...original, ...r.montos, monedaMontos: "PEN" };
  };

  it("370.00 + 66.60 → 436.60, sin avisos", () => {
    const r = corregir(original, nuevos);
    expect(r).toMatchObject({ ok: true, montos: { baseGravada: "370.00", igv: "66.60", total: "436.60" }, avisos: [] });
  });

  it("1 modificada, impacto -0.90, y el archivo sigue con USD y 3.750", () => {
    const v = corregida();
    const c = cambios([original], [v]);
    expect([c.modificadas, c.impactoIgv.total.toString()]).toEqual([1, "-0.90"]);
    expect(tres([v])).toEqual(["370.00", "66.60", "436.60"]);
    expect(cifrasLinea(v)).toEqual(["370.00", "66.60", "436.60", "USD", "3.750"]);
  });

  it("volver al original → 375.00 + 67.50, 0 modificadas", () => {
    expect(cambios([original], [original]).modificadas).toBe(0);
    expect(tres([original])).toEqual(["375.00", "67.50", "442.50"]);
  });

  it("con los mismos montos es «sin_cambios»", () => {
    expect(corregir(original, componentesDe(original))).toEqual({ ok: false, rechazo: "sin_cambios" });
  });

  it.each([
    ["con otros montos", { baseGravada: "370.00", igv: "66.60" }],
    ["con los mismos", CIEN],
  ])("una «por confirmar» %s → «montos_sin_confirmar»", (_n, m) => {
    const antigua = usdAntigua(CIEN);
    expect(corregir(antigua, { ...componentesDe(antigua), ...m })).toEqual({ ok: false, rechazo: "montos_sin_confirmar" });
  });

  it("sin tipo de cambio → «venta_sin_tipo_cambio»", () => {
    expect(corregir(usdSire({ ...EJEMPLO, tipoCambio: null }), nuevos)).toEqual({ ok: false, rechazo: "venta_sin_tipo_cambio" });
  });

  it("una agregada ya en soles y una en 0.00 (nada que confirmar) sí se corrigen", () => {
    expect(corregir(usdEnSoles(EJEMPLO), nuevos)).toMatchObject({ ok: true, montos: { total: "436.60" } });
    expect(corregir(usdAntigua(), nuevos)).toMatchObject({ ok: true, montos: { total: "436.60" } });
  });
});

describe("CA-14 · tolerancia del IGV en USD (±0.07 con 3.750; 375.11 × 18 % = 67.52)", () => {
  const venta = (base: typeof usdSire, igv: string, over: Parameters<typeof usdSire>[0] = {}) =>
    base({ baseGravada: "375.11", igv, ...over });
  const porLasDosRutas = (v: VentaLeidaPlana) => ({ previo: !codigos(v).includes("IGV"), alLeer: igvVentaCuadra(v, "202610") });

  describe.each([["del SIRE", usdSire], ["agregada en soles", usdEnSoles]] as const)("venta USD %s", (_n, base) => {
    it.each([
      ["67.44", false], ["67.45", true], ["67.52", true], ["67.59", true], ["67.60", false],
    ])("IGV %s: cuadra = %s en el previo y al leer", (igv, ok) => {
      expect(porLasDosRutas(venta(base, igv))).toEqual({ previo: ok, alLeer: ok });
    });
  });

  it.each([["67.50", false], ["67.51", true], ["67.53", true], ["67.54", false]])("en PEN sigue ±0.01: IGV %s → %s", (igv, ok) => {
    expect(porLasDosRutas(venta(usdEnSoles, igv, { moneda: "PEN", tipoCambio: null }))).toEqual({ previo: ok, alLeer: ok });
  });

  it("con los montos todavía en dólares, ±0.01: 100.00 con 18.03 da error IGV además de «por confirmar»", () => {
    expect(codigos(usdAntigua({ baseGravada: "100.00", igv: "18.03" }))).toEqual(["IGV", "MONTOS_POR_CONFIRMAR"]);
  });

  it.each([["-67.59", true], ["-67.60", false]])("el descuento con su IGV %s → %s", (descuentoIgv, ok) => {
    const v = usdEnSoles({ descuentoBase: "-375.11", descuentoIgv });
    expect(porLasDosRutas(v)).toEqual({ previo: ok, alLeer: ok });
  });

  it.each([["-67.59", true], ["-67.60", false]])("nota de un periodo anterior (se mira la suma): IGV %s → %s", (descuentoIgv, ok) => {
    const v = usdEnSoles({
      tipo: "07", serie: "FC01", baseGravada: "-375.11", descuentoIgv,
      datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", modificado: { fecha: "2026-09-15", tipo: "01", serie: "F001", numero: "99" } },
    });
    expect(porLasDosRutas(v)).toEqual({ previo: ok, alLeer: ok });
  });

  it("caso real: 0.50 + 0.10 con total 0.59 no cuadra; corregirla con los mismos montos la deja en 0.60", () => {
    const v = usdSire({ tipoCambio: "3.300", baseGravada: "0.50", igv: "0.10", total: "0.59" });
    expect(codigos(v)).toEqual(["CUADRE"]);
    const r = corregirVenta(v, componentesDe(v) as unknown as MontosCorregirVenta, "202610");
    expect(r).toMatchObject({ ok: true, montos: { total: "0.60" } });
    if (r.ok) expect(codigos({ ...v, ...r.montos, monedaMontos: "PEN" } as VentaLeidaPrueba)).toEqual([]);
  });
});

describe("IVAP en USD (±0.07 con 3.750; 375.11 × 4 % = 15.00)", () => {
  const venta = (ivap: string, over: Parameters<typeof usdSire>[0] = {}) => usdEnSoles({ baseIvap: "375.11", ivap, ...over });
  const avisa = (v: VentaLeidaPrueba): boolean => previo([], [v]).avisos.some((a) => a.codigo === "IVAP_NO_CUADRA");

  it.each([["14.93", false], ["15.07", false], ["14.92", true], ["15.08", true]])("IVAP %s: avisa = %s en el previo", (ivap, esperado) => {
    expect(avisa(venta(ivap))).toBe(esperado);
  });

  it.each([["15.01", false], ["15.02", true]])("en PEN sigue ±0.01: IVAP %s → avisa = %s", (ivap, esperado) => {
    expect(avisa(venta(ivap, { moneda: "PEN", tipoCambio: null }))).toBe(esperado);
  });

  it.each([["15.07", []], ["15.08", ["ivap_no_cuadra"]]] as const)("al corregir a IVAP %s: avisos %j", (ivap, avisos) => {
    const v = venta("15.00");
    const r = corregirVenta(v, { ...componentesDe(v), ivap } as unknown as MontosCorregirVenta, "202610");
    expect(r).toMatchObject({ ok: true, avisos });
  });

  it("del SIRE: base 1875.00 e IVAP 75.00 se suman tal cual, sin IGV", () => {
    const v = usdSire({ baseIvap: "1875.00", ivap: "75.00" });
    const t = resumen(v).total;
    expect([col(t, "baseIvap"), col(t, "ivap"), t.igv, t.total]).toEqual(["1875.00", "75.00", "0.00", "1950.00"]);
    expect(prev(v).errores).toEqual([]);
  });
});

describe("los doce componentes distintos en una venta USD", () => {
  const sire = usdSire({ ...DOCE_DISTINTOS, total: TOTAL_DOCE });

  it("del SIRE: cada uno sale en su columna sin convertir; excluirla resta IGV + descuento de IGV = -9.00", () => {
    const t = resumen(sire).total;
    for (const c of DOCE) expect(col(t, c), c).toBe(DOCE_DISTINTOS[c]);
    expect(t.total).toBe(TOTAL_DOCE);
    expect(cambios([sire], [{ ...sire, excluida: true }]).impactoIgv.total.toString()).toBe("-9.00");
    const m = mes("202610", [sire]);
    expect([String(m.gravadas), String(m.noGravadas)]).toEqual(["50.00", "8.00"]);
  });

  it("por confirmar: el resumen convierte cada columna y el total es 1104.38", () => {
    const antigua = usdAntigua({ ...DOCE_DISTINTOS, total: TOTAL_DOCE });
    const t = resumen(antigua).total;
    expect([t.baseGravada, col(t, "descuentoBase"), col(t, "ivap"), t.icbper, t.total]).toEqual(["375.00", "-187.50", "30.00", "1.88", "1104.38"]);
    expect(cambios([], [antigua]).impactoIgv.total.toString()).toBe("33.75");
  });
});

describe("huella (plan: `[documento, montos]` si difieren)", () => {
  it("una venta USD en soles lleva las dos monedas", () => {
    expect(huella(usdSire(EJEMPLO))).toContain('["USD","PEN"]');
  });

  it("en PEN y en USD por confirmar la moneda va sola, como antes", () => {
    expect(huella(usdAntigua(CIEN))).not.toContain('["USD",');
    const soles = ventaLeida();
    expect(huella(soles)).not.toContain('["PEN",');
    expect(huella({ ...soles, monedaMontos: "PEN" } as VentaLeidaPrueba)).toBe(huella(soles));
  });
});

describe("propiedad · el tipo de cambio de una venta del SIRE no altera ningún total", () => {
  const monto = fc.integer({ min: -500_000_000, max: 500_000_000 }).map(centavosAString);
  const tc = fc.integer({ min: 1, max: 9_999_999 }).map((m) => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, "0")}`);
  const fila = fc.record({ baseGravada: monto, descuentoBase: monto, igv: monto, exonerada: monto, inafecta: monto, ivap: monto, uno: tc, otro: tc });

  it("resumen, impacto y prorrata son los mismos con cualquier TC", () => {
    fc.assert(
      fc.property(fc.array(fila, { minLength: 1, maxLength: 12 }), (filas) => {
        const con = (cual: "uno" | "otro") =>
          filas.map(({ uno, otro, ...montos }, i) =>
            usdSire({ ...montos, id: `f${i}`, numero: String(i + 1), tipoCambio: cual === "uno" ? uno : otro }),
          );
        const totales = (vs: VentaLeidaPrueba[]) => {
          const m = mes("202610", vs);
          return {
            resumen: resumen(...vs),
            impacto: cambios(vs, vs.map((v) => ({ ...v, excluida: true }))).impactoIgv.total.toString(),
            prorrata: [String(m.gravadas), String(m.noGravadas)],
          };
        };
        const a = totales(con("uno"));
        expect(totales(con("otro"))).toEqual(a);
        expect(a.resumen.total.baseGravada).toBe(
          aTexto(filas.reduce((s, f) => s + aCentimos(f.baseGravada), 0n)),
        );
      }),
      { numRuns: NUM_RUNS, seed: SEMILLA },
    );
  });
});
