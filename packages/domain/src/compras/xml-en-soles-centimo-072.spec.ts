// Spec 072 · corte 2 · A5 (H-A4-1, H-A4-2): con el XML convertido, la columna que difiere en un céntimo de lo que falta es ese mismo monto:
// se mueve entera, la explicación nombra la columna y lo guardado se explica y se acepta igual. En soles, nada cambia. Cifras inventadas.
import { describe, expect, it } from "vitest";
import { detalleSanJuan } from "../../tests/ayudas/ubl";
import { Money, aceptarSugerenciaGuardada, crearEvaluarCompras, detallarHallazgo } from "../index";
import type { CompraEvaluable, HallazgoJson } from "../index";
import type { DetalleXml } from "../ubl/index";

const RUC = "20700000011";
const PROVEEDOR = [{ tipo: "6", numero: RUC }];
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
const XML_CERO = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00" };
type Montos = Partial<typeof CERO>;

const detalle = (t: Partial<DetalleXml["totales"]>, moneda: "USD" | "PEN" = "USD"): DetalleXml => detalleSanJuan({ moneda, totales: { ...XML_CERO, ...t } });
const suma = (m: Montos): string => Money.suma(Object.values(m).map((v) => Money.desde(v, "PEN")), "PEN").toString();
/** Compra del SIRE en dólares (TC 3.750) con los montos en soles y el total = Σ. */
const compra = (montos: Montos, xml: DetalleXml, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: "6", docNumero: RUC, tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
  moneda: "USD", tipoCambio: "3.750", origen: "sire", monedaMontos: null, clasificada: false,
  montos: { ...CERO, ...montos, total: suma(montos) }, xml: { origen: "real", detalle: xml }, ...o,
});
const PEN = { moneda: "PEN", tipoCambio: null } as const;
/** El hallazgo de la regla, tras la ida y vuelta por jsonb. */
const guardado = (c: CompraEvaluable, regla: string, marcado = false): HallazgoJson => {
  const hs = crearEvaluarCompras(PROVEEDOR, { xmlSimuladoEnReglas: false, proveedoresIsc: marcado ? PROVEEDOR : [] })(c);
  return JSON.parse(JSON.stringify(hs.find((h) => h.regla === regla))) as HallazgoJson;
};
const vista = (h: HallazgoJson): string => detallarHallazgo(h, { tipo: "01", emision: "2026-10-02" }).explicacion;
const aceptar = (c: CompraEvaluable, hallazgo: HallazgoJson, marcado = false) =>
  aceptarSugerenciaGuardada({
    compra: c, hallazgo, proveedoresConocidos: PROVEEDOR, proveedoresIsc: marcado ? PROVEEDOR : [], confirmar: true, dato: undefined, enMasa: false,
  });

const ISC = { isc: "770.00", total: "770.00" };
const ICB = { gravado: "100.00", igv: "18.00", noGravado: "40.00", icbper: "0.50", total: "158.50" };
const DICE_ISC = "Base gravada con IGV 0: el XML indica ISC 2887.50, de US$ 770.00 con TC 3.750";
const DICE_ICB = "El XML indica ICBPER 1.88, de US$ 0.50 con TC 3.750: 1.88 no está en su columna";
const entera = (columna: string, monto: string): string => `; se mueve todo lo de «${columna}» (${monto}): el céntimo es redondeo`;

describe("la columna a un céntimo se mueve entera", () => {
  it.each<[string, string, Montos, Partial<DetalleXml["totales"]>, string, Montos]>([
    ["ISC, un céntimo menos", "R-ISC", { biDg: "2887.49" }, ISC, DICE_ISC + entera("Base DG", "2887.49"), { biDg: "0.00", isc: "2887.49" }],
    ["ISC, un céntimo más", "R-ISC", { biDng: "2887.51" }, ISC, DICE_ISC + entera("Base DNG", "2887.51"), { biDng: "0.00", isc: "2887.51" }],
    ["ISC igual", "R-ISC", { biDg: "2887.50" }, ISC, DICE_ISC, { biDg: "0.00", isc: "2887.50" }],
    ["ISC, dos céntimos más: el resto queda en la base", "R-ISC", { biDg: "2887.52" }, ISC, DICE_ISC, { biDg: "0.02", isc: "2887.50" }],
    ["ISC con una parte ya en su columna", "R-ISC", { biDg: "2787.49", isc: "100.00" }, ISC, DICE_ISC + entera("Base DG", "2787.49"), { biDg: "0.00", isc: "2887.49" }],
    ["ICBPER en otros tributos", "R-ICB", { biDg: "375.00", igvDg: "67.50", noGravado: "150.00", otrosTributos: "1.87" }, ICB,
      DICE_ICB + entera("Otros tributos", "1.87"), { otrosTributos: "0.00", noGravado: "150.00", icbper: "1.87" }],
    ["ICBPER en no gravado", "R-ICB", { biDg: "375.00", igvDg: "67.50", noGravado: "1.89" }, { ...ICB, noGravado: "0.00", total: "118.50" },
      DICE_ICB + entera("No gravado", "1.89"), { noGravado: "0.00", icbper: "1.89" }],
    ["ICBPER en la base", "R-ICB", { biDgng: "1.87" }, { icbper: "0.50", total: "0.50" }, DICE_ICB + entera("Base DGNG", "1.87"), { biDgng: "0.00", icbper: "1.87" }],
  ])("%s", (_n, regla, montos, totales, explicacion, esperado) => {
    const c = compra(montos, detalle(totales));
    const h = guardado(c, regla);
    expect(h.requiereConfirmacion).toBe(true);
    expect(vista(h)).toBe(explicacion);
    expect(aceptar(c, h)).toMatchObject({ ok: true, montos: { ...esperado, total: c.montos.total } });
  });

  it("ISC de un proveedor marcado y nota de crédito en negativo", () => {
    const marcada = compra({ biDg: "2887.49", igvDg: "519.75" }, detalle({ ...ISC, igv: "138.60", total: "908.60" }));
    const h = guardado(marcada, "R-ISC", true);
    expect(vista(h)).toBe(`Proveedor emisor de ISC: el XML indica ISC 2887.50, de US$ 770.00 con TC 3.750${entera("Base DG", "2887.49")}`);
    expect(aceptar(marcada, h, true)).toMatchObject({ ok: true, montos: { biDg: "0.00", isc: "2887.49" } });

    const base = detalle({ isc: "-770.00", total: "-770.00" });
    const nota = compra({ biDg: "-2887.49" }, { ...base, identidad: { ...base.identidad, tipo: "07" } }, { tipoDoc: "07" });
    expect(aceptar(nota, guardado(nota, "R-ISC"))).toMatchObject({ ok: true, montos: { biDg: "0.00", isc: "-2887.49", total: "-2887.49" } });
  });

  it("lo guardado con otro monto (el del XML en vez del de la columna) no se aplica", () => {
    const c = compra({ biDg: "2887.51" }, detalle(ISC));
    const h = guardado(c, "R-ISC");
    const otro = { ...h, sugerencia: { ...(h.sugerencia as object), monto: "2887.50" } };
    expect(aceptar(c, otro)).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });
});

describe("en soles el céntimo sigue contando", () => {
  it("base con un céntimo menos: sin sugerencia; con uno más: queda en la base", () => {
    const xml = detalle({ isc: "2887.50", total: "2887.50" }, "PEN");
    expect(guardado(compra({ biDg: "2887.49" }, xml, PEN), "R-ISC").sugerencia).toBeNull();
    const c = compra({ biDg: "2887.51" }, xml, PEN);
    expect(aceptar(c, guardado(c, "R-ISC"))).toMatchObject({ ok: true, montos: { biDg: "0.01", isc: "2887.50" } });
  });

  it("ICBPER 1.88 con 1.87 en otros tributos: sigue saliendo del no gravado", () => {
    const xml = detalle({ gravado: "375.00", igv: "67.50", noGravado: "150.00", icbper: "1.88", total: "594.38" }, "PEN");
    const h = guardado(compra({ biDg: "375.00", igvDg: "67.50", noGravado: "150.00", otrosTributos: "1.87" }, xml, PEN), "R-ICB");
    expect(h).toMatchObject({ sugerencia: { origen: "noGravado", monto: "1.88" }, requiereConfirmacion: false });
  });
});
