// Spec 033 · T18 (ronda adversarial 2): R-ICB corregida en T17 (H-2: la BI conserva gravado + ISC pendiente del XML) frente a R-ISC y
// R-RED en la misma fila y en cualquier orden de aceptación, idempotencia de aceptar / deshacer / re-aceptar (individual y masivo) y
// el borde de NUMERIC(14,2) con ISC e ICBPER a la vez. Solo la API pública del motor (D-2; CA-1, CA-2).
import { describe, expect, it } from "vitest";
import { PROV, ctxBase, de, evaluar, fila, xmlDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";
import { COLUMNAS_COMPRA, MontosComprobante } from "../comprobante/index";
import type { Moneda } from "../dinero/index";
import { aplicarMasivo, aplicarSugerencia } from "./index";
import type { CodigoRegla, ContextoReglas, FilaEvaluable, Hallazgo, ResumenXml } from "./index";

const C = { tipo: "01", serie: "F001", numero: "3064" } as const;
type MontosXml = Parameters<typeof xmlDe>[0];
const xmlC = (o: MontosXml): ResumenXml => ({ ...xmlDe(o), comprobante: { ...C } });
const filaC = (columnas: Columnas, xml: ResumenXml, over: Parameters<typeof fila>[1] = {}): FilaEvaluable =>
  fila(columnas, { comprobante: { ...C }, xml, ...over });
const ent = (filas: FilaEvaluable[], contexto: ContextoReglas) => ({ filas, contexto });
const foto = (m: MontosComprobante): string =>
  [...COLUMNAS_COMPRA.filter((c) => !m.obtener(c).esCero()).map((c) => `${c}=${m.obtener(c).toString()}`), `total=${m.total.toString()}`].join(" ");
const REGLAS: readonly CodigoRegla[] = ["R-ISC", "R-ICB", "R-RED"];
const conSugerencia = (hs: readonly Hallazgo[], r: CodigoRegla): Hallazgo | undefined =>
  de(hs, r).find((h) => h.sugerencia?.tipo === "mover" || h.sugerencia?.tipo === "ajustar");

/** Acepta, re-evaluando cada vez, la primera sugerencia según `prioridad` hasta que no quede ninguna de R-ISC / R-ICB / R-RED. */
function converger(f0: FilaEvaluable, ctx: ContextoReglas, prioridad: readonly CodigoRegla[]): { final: string; pasos: string[] } {
  let f = f0;
  const pasos: string[] = [];
  for (let i = 0; i < 8; i++) {
    const hs = evaluar([f], ctx).hallazgos;
    const h = prioridad.map((r) => conSugerencia(hs, r)).find((x) => x !== undefined);
    if (h === undefined) return { final: foto(f.montos), pasos };
    f = { ...f, montos: aplicarSugerencia(f.montos, h, undefined, ent([f], ctx)).montos };
    pasos.push(h.regla);
  }
  return { final: `sin converger: ${foto(f.montos)}`, pasos };
}
const permutaciones = (xs: readonly CodigoRegla[]): CodigoRegla[][] =>
  xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutaciones([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));

interface Escenario {
  nombre: string;
  f: FilaEvaluable;
  ctx: ContextoReglas;
  /** Lo que el XML dice que debe quedar (columnas ≠ 0 y total). */
  esperado: string;
}
const descuadrada = (moneda: Moneda, columnas: Columnas, total: string, xml: ResumenXml): FilaEvaluable => ({
  id: "f1",
  proveedor: { ...PROV },
  comprobante: { ...C },
  documento: { moneda, tipoCambio: null },
  fechaEmision: "2026-10-05",
  montos: MontosComprobante.desde(moneda, { ...columnas, total }),
  xml,
});
const marcadoIsc = ctxBase({ proveedoresIsc: [{ ...PROV }] });
const ESCENARIOS: readonly Escenario[] = [
  {
    nombre: "IGV 0: BI DG = ISC 10.00 + ICBPER 1.50",
    f: filaC({ biDg: "11.50" }, xmlC({ isc: "10.00", icbper: "1.50" })),
    ctx: ctxBase(),
    esperado: "isc=10.00 icbper=1.50 total=11.50",
  },
  {
    nombre: "NC IGV 0: BI DG −11.50",
    f: filaC({ biDg: "-11.50" }, xmlC({ isc: "-10.00", icbper: "-1.50" })),
    ctx: ctxBase(),
    esperado: "isc=-10.00 icbper=-1.50 total=-11.50",
  },
  {
    nombre: "USD IGV 0 con XML USD",
    f: filaC({ biDg: "11.50" }, xmlC({ moneda: "USD", isc: "10.00", icbper: "1.50" }), { moneda: "USD" }),
    ctx: ctxBase(),
    esperado: "isc=10.00 icbper=1.50 total=11.50",
  },
  {
    nombre: "IGV 0 en céntimos: BI DG 0.03 = gravado 0.01 + ISC 0.01 + ICBPER 0.01",
    f: filaC({ biDg: "0.03" }, xmlC({ gravado: "0.01", isc: "0.01", icbper: "0.01" })),
    ctx: ctxBase(),
    esperado: "biDg=0.01 isc=0.01 icbper=0.01 total=0.03",
  },
  {
    nombre: "marcado ISC, IGV 18 %: BI DG 111.50 = 100.00 + ISC 10.00 + ICBPER 1.50",
    f: filaC({ biDg: "111.50", igvDg: "19.80" }, xmlC({ gravado: "100.00", igv: "19.80", isc: "10.00", icbper: "1.50" })),
    ctx: marcadoIsc,
    esperado: "biDg=100.00 igvDg=19.80 isc=10.00 icbper=1.50 total=131.30",
  },
  {
    nombre: "R-RED + R-ICB: total del SIRE contó dos veces el ICBPER (121.00 con Σ 119.50)",
    f: descuadrada("PEN", { biDg: "101.50", igvDg: "18.00" }, "121.00", xmlC({ gravado: "100.00", igv: "18.00", icbper: "1.50" })),
    ctx: ctxBase(),
    esperado: "biDg=100.00 igvDg=18.00 icbper=1.50 total=119.50",
  },
  {
    nombre: "R-RED + R-ISC + R-ICB: IGV 0, ISC y ICBPER en la BI y total con 0.01 de más",
    f: descuadrada("PEN", { biDg: "11.50" }, "11.51", xmlC({ isc: "10.00", icbper: "1.50" })),
    ctx: ctxBase(),
    esperado: "isc=10.00 icbper=1.50 total=11.50",
  },
];

describe("T18 · R-ICB + R-ISC + R-RED en la misma fila (CA-2: nunca mueven dos veces la misma BI; el resultado no depende del orden)", () => {
  it("en todas las permutaciones de aceptación (re-evaluando entre una y otra) la fila converge a lo que dice el XML", () => {
    const malos: string[] = [];
    for (const e of ESCENARIOS) {
      for (const p of permutaciones(REGLAS)) {
        let r: { final: string; pasos: string[] };
        try {
          r = converger(e.f, e.ctx, p);
        } catch (err) {
          r = { final: `lanza ${(err as Error).name}`, pasos: [] };
        }
        if (r.final !== e.esperado) malos.push(`${e.nombre} · orden ${p.join(">")} · pasos ${r.pasos.join(",")} → ${r.final}`);
      }
    }
    expect(malos).toEqual([]);
  });
});

describe("T18 · idempotencia de aceptar / deshacer / re-aceptar R-ICB (CA-2: aceptada no reaparece; D-7: una por compra)", () => {
  it("re-aplicar el mismo hallazgo sobre lo ya aplicado se rechaza; deshacer y re-aceptar da lo mismo; en masivo duplicado se aplica una vez", () => {
    const ctx = ctxBase();
    const f = filaC({ biDg: "101.50", igvDg: "18.00" }, xmlC({ gravado: "100.00", igv: "18.00", icbper: "1.50" }));
    const h = de(evaluar([f], ctx).hallazgos, "R-ICB")[0]!;
    expect(h.sugerencia?.tipo).toBe("mover");
    const m1 = aplicarSugerencia(f.montos, h, undefined, ent([f], ctx)).montos;
    expect(foto(m1)).toBe("biDg=100.00 igvDg=18.00 icbper=1.50 total=119.50");

    // Re-aceptar sobre lo aceptado (doble clic, reintento): no debe mover otra vez 1.50.
    let doble: string;
    try {
      doble = foto(aplicarSugerencia(m1, h, undefined, ent([{ ...f, montos: m1 }], ctx)).montos);
    } catch (e) {
      doble = `rechazado (${(e as Error).name})`;
    }
    expect(doble.startsWith("rechazado"), `re-aplicar dio ${doble}`).toBe(true);
    expect(de(evaluar([{ ...f, montos: m1 }], ctx).hallazgos, "R-ICB"), "aceptada no reaparece").toEqual([]);

    // Deshacer (vuelven los montos originales) y re-aceptar el hallazgo de la nueva evaluación: mismo resultado.
    const h2 = de(evaluar([f], ctx).hallazgos, "R-ICB")[0]!;
    expect(foto(aplicarSugerencia(f.montos, h2, undefined, ent([f], ctx)).montos)).toBe(foto(m1));

    // Masivo con el mismo hallazgo dos veces para la misma fila (dos pestañas): una aplicada y una rechazada.
    const r = aplicarMasivo([{ montos: f.montos, hallazgo: h }, { montos: f.montos, hallazgo: h }], ent([f], ctx));
    expect({ aplicadas: r.aplicadas.length, rechazadas: r.rechazadas.length }).toEqual({ aplicadas: 1, rechazadas: 1 });
    expect(foto(r.aplicadas[0]!.montos)).toBe(foto(m1));

    // Masivo con R-ISC y R-ICB de la MISMA evaluación, en los dos órdenes: nunca sacan de la BI más que ISC + ICBPER del XML.
    const g = filaC({ biDg: "11.50" }, xmlC({ isc: "10.00", icbper: "1.50" }));
    const hs = evaluar([g], ctx).hallazgos;
    const isc = conSugerencia(hs, "R-ISC")!;
    const icb = conSugerencia(hs, "R-ICB")!;
    for (const orden of [[isc, icb], [icb, isc]]) {
      const m = aplicarMasivo(orden.map((x) => ({ montos: g.montos, hallazgo: x })), ent([g], ctx));
      const ultimo = m.aplicadas.at(-1)!.montos;
      expect(ultimo.obtener("biDg").esNegativo(), `${orden.map((x) => x.regla).join(">")}: ${foto(ultimo)}`).toBe(false);
      expect(ultimo.total.toString()).toBe("11.50");
    }
  });
});

describe("T18 · borde de NUMERIC(14,2) con ISC e ICBPER a la vez", () => {
  it("BI 999 999 999 999.99 = gravado + ISC + ICBPER: converge sin lanzar; si gravado + ISC pendiente desborda, hallazgo sin sugerencia", () => {
    const max = "999999999999.99";
    const f = filaC({ biDg: max }, xmlC({ gravado: "999999999989.00", isc: "10.00", icbper: "0.99", total: max }));
    for (const p of permutaciones(REGLAS))
      expect(converger(f, ctxBase(), p).final, p.join(">")).toBe(`biDg=999999999989.00 isc=10.00 icbper=0.99 total=${max}`);
    const nc = filaC({ biDg: `-${max}` }, xmlC({ gravado: "-999999999989.00", isc: "-10.00", icbper: "-0.99", total: `-${max}` }));
    expect(converger(nc, ctxBase(), REGLAS).final).toBe(`biDg=-999999999989.00 isc=-10.00 icbper=-0.99 total=-${max}`);

    // gravado del XML + ISC pendiente = 1 000 000 000 000.00 (fuera de rango): no hay origen seguro, sin sugerencia ni excepción.
    const g = filaC({ biDg: max }, xmlC({ gravado: max, isc: "0.01", icbper: "0.99", total: max }));
    let hs: readonly Hallazgo[] = [];
    expect(() => {
      hs = evaluar([g], ctxBase()).hallazgos;
    }).not.toThrow();
    const icb = de(hs, "R-ICB");
    expect(icb.map((h) => h.sugerencia)).toEqual([null]);
  });
});
