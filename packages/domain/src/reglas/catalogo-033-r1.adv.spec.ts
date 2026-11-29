// Spec 033 · T16 (ronda adversarial 1): R-ICB pura contra R-ISC, NC, USD y desbordes (D-2; CA-1, CA-2; «Puntos para el
// adversario»: R-ICB contra R-ISC y R-RED, doble movimiento de la misma BI, NC negativa, USD). Solo la API pública del motor.
import { describe, expect, it } from "vitest";
import { PROV, ctxBase, de, evaluar, fila, sug, unico, xmlDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";
import { Money } from "../dinero/index";
import { aplicarSugerencia } from "./index";
import type { FilaEvaluable, Hallazgo, ResumenXml } from "./index";

const C = { tipo: "01", serie: "F001", numero: "3064" } as const;
const ent = (filas: FilaEvaluable[], contexto = ctxBase()) => ({ filas, contexto });
type MontosXml = Parameters<typeof xmlDe>[0];
const xmlC = (o: MontosXml): ResumenXml => ({ ...xmlDe(o), comprobante: { ...C } });
const filaC = (columnas: Columnas, xml: ResumenXml, over: Parameters<typeof fila>[1] = {}): FilaEvaluable =>
  fila(columnas, { comprobante: { ...C }, xml, ...over });

/** Suma de lo que R-ISC y R-ICB sacan de `biDg` en sus sugerencias `mover`. */
function sacadoDeBiDg(hs: readonly Hallazgo[]): Money {
  const montos: Money[] = [];
  for (const h of hs) {
    if ((h.regla === "R-ISC" || h.regla === "R-ICB") && h.sugerencia?.tipo === "mover" && h.sugerencia.origen === "biDg") {
      montos.push(h.sugerencia.monto);
    }
  }
  return Money.suma(montos, "PEN");
}

describe("T16 · R-ICB y R-ISC sobre una BI que, según el XML, ya es gravado + ISC (CA-2: nunca mueven dos veces la misma BI)", () => {
  // La BI DG trae exactamente gravado + ISC del XML; el ICBPER del XML no está en la fila. Mover el ICBPER desde la BI saca de
  // ella algo que el XML dice que es ISC: entre las dos reglas se sacaría más de lo que la BI tiene por encima del gravado.
  it("IGV 0: BI DG 100.00 = gravado 0.00 + ISC 100.00; ICBPER 1.50 del XML ausente → R-ICB no debe proponer mover desde biDg", () => {
    const x = xmlC({ gravado: "0.00", igv: "0.00", isc: "100.00", icbper: "1.50" });
    const f = filaC({ biDg: "100.00" }, x);
    const hs = evaluar([f]).hallazgos;
    expect(sug(unico(hs, "R-ISC"), "mover").monto.toString()).toBe("100.00");
    // BI − gravado del XML = 100.00: lo que ambas sacan de biDg no puede pasar de ahí.
    const sacado = sacadoDeBiDg(hs);
    expect(sacado.comparar(Money.desde("100.00", "PEN")) <= 0, `R-ISC + R-ICB sacan ${sacado.toString()} de una BI de 100.00`).toBe(true);
  });

  it("IGV 18 % sobre gravado + ISC, proveedor marcado ISC: aceptar R-ICB primero no debe impedir que la BI llegue al gravado del XML", () => {
    // XML: gravado 100.00, ISC 10.00, IGV 19.80 (18 % de 110.00), ICBPER 1.50. Fila: BI DG 110.00, IGV 19.80; sin ICBPER.
    const x = xmlC({ gravado: "100.00", igv: "19.80", isc: "10.00", icbper: "1.50" });
    const ctx = ctxBase({ proveedoresIsc: [{ ...PROV }] });
    const f = filaC({ biDg: "110.00", igvDg: "19.80" }, x);
    const hs = evaluar([f], ctx).hallazgos;
    const icb = de(hs, "R-ICB")[0];
    if (icb?.sugerencia?.tipo !== "mover" || icb.sugerencia.origen !== "biDg") return; // sin mover desde la BI: correcto
    // Secuencia que permite la API: aceptar R-ICB, re-evaluar y aceptar la R-ISC nueva.
    const tras1 = aplicarSugerencia(f.montos, icb, undefined, ent([f], ctx)).montos;
    const f2: FilaEvaluable = { ...f, montos: tras1 };
    const isc2 = de(evaluar([f2], ctx).hallazgos, "R-ISC").find((h) => h.sugerencia?.tipo === "mover");
    const final = isc2 ? aplicarSugerencia(tras1, isc2, undefined, ent([f2], ctx)).montos : tras1;
    // Hoy: R-ICB saca 1.50 del ISC que está en la BI; con BI 108.50 el IGV ya no cuadra, R-ISC no vuelve y 8.50 de ISC quedan en la BI.
    expect(final.obtener("biDg").toString(), "tras R-ICB y la R-ISC siguiente, la BI DG debe quedar en el gravado del XML (100.00)").toBe("100.00");
  });
});

describe("T16 · R-ICB en NC, USD y en el borde de NUMERIC(14,2)", () => {
  it("NC: BI DG −101.50 con ICBPER −1.50 del XML dentro → mover −1.50 de biDg; la BI queda en −100.00 y el total no cambia", () => {
    const x = xmlC({ gravado: "-100.00", igv: "-18.00", icbper: "-1.50" });
    const f = filaC({ biDg: "-101.50", igvDg: "-18.00" }, x);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    const s = sug(h, "mover");
    expect([s.origen, s.destino, s.monto.toString()]).toEqual(["biDg", "icbper", "-1.50"]);
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f])).montos;
    expect([r.obtener("biDg").toString(), r.obtener("icbper").toString(), r.total.toString()]).toEqual(["-100.00", "-1.50", "-119.50"]);
  });

  it("USD con XML en USD: mueve 1.50 USD (nunca soles) y el total en USD no cambia", () => {
    const x = xmlC({ moneda: "USD", gravado: "100.00", igv: "18.00", icbper: "1.50" });
    const f = filaC({ biDg: "100.00", igvDg: "18.00", otrosTributos: "1.50" }, x, { moneda: "USD" });
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    const s = sug(h, "mover");
    expect([s.origen, s.monto.toString(), s.monto.moneda]).toEqual(["otrosTributos", "1.50", "USD"]);
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f])).montos;
    expect([r.moneda, r.total.toString()]).toEqual(["USD", "119.50"]);
  });

  it("dif fuera de NUMERIC(14,2) (XML 999999999999.99, fila −999999999999.99): hallazgo sin sugerencia, sin lanzar", () => {
    const x = xmlC({ gravado: "0.00", icbper: "999999999999.99" });
    const f = filaC({ icbper: "-999999999999.99", noGravado: "999999999999.99" }, x);
    let hs: readonly Hallazgo[] = [];
    expect(() => {
      hs = evaluar([f]).hallazgos;
    }).not.toThrow();
    const icb = de(hs, "R-ICB");
    expect(icb).toHaveLength(1);
    expect(icb[0]!.sugerencia).toBeNull();
  });
});
