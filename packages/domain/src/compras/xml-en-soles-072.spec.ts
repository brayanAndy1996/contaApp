// Spec 072 · corte 2 · A1 (rojo): R-11 y CA-16 en el dominio. Un XML en dólares sobre una fila en soles de un comprobante en
// dólares alimenta las reglas convertido con el TC de la fila: siempre con confirmación, sin lote, sin mover diferencias de hasta
// 0.01, y la explicación dice los dólares, el TC y los soles. R-RED no cambia. Cifras inventadas; RUC de los fixtures.
import { describe, expect, it } from "vitest";
import { ctx, fila, xml } from "../../tests/ayudas/filas-motor";
import { detalleMixta, detalleSanJuan } from "../../tests/ayudas/ubl";
import { Money, aceptarSugerenciaGuardada, crearEvaluarCompras, detallarHallazgo, evaluarReglas } from "../index";
import type { CompraEvaluable, HallazgoJson, OpcionesEvaluar } from "../index";
import type { DetalleXml } from "../ubl/index";

const USD = { moneda: "USD", tipoCambio: "3.750" } as const;
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
const PROV_ISC = "20700000011";
const PROV_MIXTO = "20700000045";

/** Compra del SIRE de un documento en dólares (TC 3.750), montos en soles; proveedor y comprobante de San Juan (F001-1040). */
function compra(montos: Partial<typeof CERO>, o: Partial<CompraEvaluable> = {}): CompraEvaluable {
  return {
    docTipo: "6", docNumero: PROV_ISC, tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
    ...USD, origen: "sire", monedaMontos: null, clasificada: false,
    montos: { ...CERO, ...montos },
    ...o,
  };
}
const mixta = (montos: Partial<typeof CERO>, o: Partial<CompraEvaluable> = {}): CompraEvaluable =>
  compra(montos, { docNumero: PROV_MIXTO, numero: "2056", fecha: "2026-10-05", ...o });

const totales = (t: Partial<DetalleXml["totales"]>): DetalleXml["totales"] => ({
  gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00", ...t,
});
/** XML en dólares con la identidad de San Juan y sin glosas que disparen otras reglas. */
const enUsd = (t: Partial<DetalleXml["totales"]>, o: Partial<DetalleXml> = {}): DetalleXml =>
  detalleSanJuan({ moneda: "USD", totales: totales(t), ...o });
/** ISC US$ 50.00 (CA-4 y CA-16). */
const XML_ISC = enUsd({ gravado: "216.67", isc: "50.00", total: "266.67" });
/** Mixta 21.48 / 1.61 en dólares: en soles 33.64, 6.04 y 46.91 (86.59). */
const XML_MIXTA = detalleMixta({ moneda: "USD" });
/** ICBPER US$ 0.50 → 1.88; en soles 375.00 + 67.50 + 3.11 + 1.88 = 447.49. */
const XML_ICBPER = enUsd({ gravado: "100.00", igv: "18.00", noGravado: "0.83", icbper: "0.50", total: "119.33" });

const con = (c: CompraEvaluable, detalle: DetalleXml): CompraEvaluable => ({ ...c, xml: { origen: "real", detalle } });
const evaluar = (c: CompraEvaluable, o: Partial<OpcionesEvaluar> = {}): HallazgoJson[] =>
  crearEvaluarCompras([{ tipo: c.docTipo, numero: c.docNumero }], { xmlSimuladoEnReglas: false, ...o })(c);
const regla = (hs: HallazgoJson[], r: string) => hs.find((h) => h.regla === r);
const monto = (h: HallazgoJson | undefined): unknown => (h?.sugerencia as { monto?: string } | null | undefined)?.monto;
/** Ida y vuelta por jsonb, como lo guarda `compra_hallazgo`. */
const guardado = (h: HallazgoJson): HallazgoJson => JSON.parse(JSON.stringify(h)) as HallazgoJson;
const vista = (c: CompraEvaluable, h: HallazgoJson) => detallarHallazgo(guardado(h), { tipo: c.tipoDoc, emision: c.fecha });
function aceptar(c: CompraEvaluable, h: HallazgoJson, o: { confirmar?: boolean; enMasa?: boolean } = {}) {
  return aceptarSugerenciaGuardada({
    compra: c, hallazgo: guardado(h), proveedoresConocidos: [{ tipo: c.docTipo, numero: c.docNumero }],
    confirmar: o.confirmar ?? true, dato: undefined, enMasa: o.enMasa ?? false,
  });
}
/** No entra en lote y exige confirmar antes de aplicarse. */
function soloConConfirmacion(c: CompraEvaluable, h: HallazgoJson): void {
  expect(h.requiereConfirmacion).toBe(true);
  expect(vista(c, h).masiva).toBe(false);
  expect(aceptar(c, h, { enMasa: true })).toEqual({ ok: false, rechazo: "no_masiva" });
  expect(aceptar(c, h, { confirmar: false })).toEqual({ ok: false, rechazo: "requiere_confirmacion" });
}

describe("CA-16 · R-ISC con el XML convertido: mueve 187.50, nunca 50.00", () => {
  const SIN_IGV = { biDg: "1000.00", total: "1000.00" };

  it.each([
    ["SIRE sin marca", { origen: "sire", monedaMontos: null }],
    ["SIRE con marca", { origen: "sire", monedaMontos: "PEN" }],
    ["agregada ya en soles", { origen: "agregada", monedaMontos: "PEN" }],
  ] as const)("%s", (_n, o) => {
    const c = con(compra(SIN_IGV, o), XML_ISC);
    const hs = evaluar(c);
    expect(hs.map((h) => h.regla)).toEqual(["R-ISC"]);
    expect(hs[0]).toMatchObject({ sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto: "187.50" }, requiereConfirmacion: true });
  });

  it("aceptarla exige confirmar, no entra en lote y deja 812.50 + 187.50 con el mismo total", () => {
    const c = con(compra(SIN_IGV), XML_ISC);
    const h = regla(evaluar(c), "R-ISC")!;
    expect(monto(h)).toBe("187.50");
    soloConConfirmacion(c, h);
    expect(aceptar(c, h)).toMatchObject({ ok: true, montos: { biDg: "812.50", isc: "187.50", total: "1000.00" }, excluir: false });
  });

  it("la explicación (guardada y vuelta a leer) dice los dólares, el TC y los soles", () => {
    const c = con(compra(SIN_IGV), XML_ISC);
    const d = vista(c, regla(evaluar(c), "R-ISC")!);
    expect(d.destino).toBe("DG");
    for (const cifra of ["50.00", "3.750", "187.50"]) expect(d.explicacion).toContain(cifra);
  });

  it("nota de crédito: mueve −187.50", () => {
    const nota = enUsd({ gravado: "-216.67", isc: "-50.00", total: "-266.67" }, { identidad: { ...XML_ISC.identidad, tipo: "07" } });
    const c = con(compra({ biDg: "-1000.00", total: "-1000.00" }, { tipoDoc: "07" }), nota);
    expect(regla(evaluar(c), "R-ISC")).toMatchObject({ sugerencia: { monto: "-187.50" }, requiereConfirmacion: true });
  });

  it("si el total del XML no cuadra, sus componentes se usan igual", () => {
    const c = con(compra(SIN_IGV), enUsd({ gravado: "216.67", isc: "50.00", total: "999.00" }));
    expect(monto(regla(evaluar(c), "R-ISC"))).toBe("187.50");
  });

  it("TC corregido (058b): se convierte con el TC vigente y lo guardado con el anterior ya no se aplica", () => {
    const antes = con(compra(SIN_IGV), XML_ISC);
    const ahora = { ...antes, tipoCambio: "3.800" };
    const h = regla(evaluar(antes), "R-ISC")!;
    expect(monto(h)).toBe("187.50");
    expect(monto(regla(evaluar(ahora), "R-ISC"))).toBe("190.00");
    expect(aceptar(ahora, h)).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });

  describe("proveedor marcado como emisor de ISC, con IGV: una diferencia de hasta 0.01 no se mueve", () => {
    const marcado = (isc: string, biDg: string, total: string): HallazgoJson | undefined =>
      regla(evaluar(con(compra({ biDg, igvDg: "180.00", isc, total }), XML_ISC), { proveedoresIsc: [{ tipo: "6", numero: PROV_ISC }] }), "R-ISC");

    it.each([["187.49", "1367.49"], ["187.51", "1367.51"]])("ISC de la fila %s (XML 187.50): sin sugerencia", (isc, total) => {
      expect(marcado(isc, "1000.00", total)).toMatchObject({ sugerencia: null });
    });

    it("con 0.02 de diferencia sí, con confirmación", () => {
      expect(marcado("187.48", "1000.00", "1367.48")).toMatchObject({ sugerencia: { monto: "0.02" }, requiereConfirmacion: true });
    });
  });
});

describe("R-ICB con el XML convertido (ICBPER US$ 0.50 → 1.88)", () => {
  const conIcbper = (icbper: string, noGravado: string): CompraEvaluable =>
    con(compra({ biDg: "375.00", igvDg: "67.50", noGravado, icbper, total: "447.49" }), XML_ICBPER);

  it("mueve 1.88 desde no gravado, con confirmación, sin lote, y la explicación dice 0.50, 3.750 y 1.88", () => {
    const c = conIcbper("0.00", "4.99");
    const h = regla(evaluar(c), "R-ICB")!;
    expect(h).toMatchObject({ sugerencia: { tipo: "mover", origen: "noGravado", destino: "icbper", monto: "1.88" } });
    soloConConfirmacion(c, h);
    for (const cifra of ["0.50", "3.750", "1.88"]) expect(vista(c, h).explicacion).toContain(cifra);
    expect(aceptar(c, h)).toMatchObject({ ok: true, montos: { noGravado: "3.11", icbper: "1.88", total: "447.49" } });
  });

  it.each([["1.87", "3.12"], ["1.89", "3.10"]])("ICBPER de la fila %s: diferencia de 0.01, sin R-ICB", (icbper, noGravado) => {
    expect(regla(evaluar(conIcbper(icbper, noGravado)), "R-ICB")).toBeUndefined();
  });

  it("con 0.02 de diferencia sí", () => {
    expect(monto(regla(evaluar(conIcbper("1.86", "3.13")), "R-ICB"))).toBe("0.02");
  });
});

describe("R-MIX: caso real mixta 21.48 / 1.61 en dólares (80.55 / 6.04 en soles)", () => {
  const FILA = { biDg: "80.55", igvDg: "6.04", total: "86.59" };

  it("el gravado convertido (33.64) es el exacto, con confirmación y sin lote; aceptar deja 33.64 y 46.91", () => {
    const c = con(mixta(FILA), XML_MIXTA);
    const h = regla(evaluar(c), "R-MIX")!;
    expect(h).toMatchObject({ sugerencia: { tipo: "separar", columnaBi: "biDg", exacto: "33.64" }, requiereConfirmacion: true });
    soloConConfirmacion(c, h);
    expect(vista(c, h).dato).toBeNull();
    for (const cifra of ["8.97", "3.750", "33.64"]) expect(vista(c, h).explicacion).toContain(cifra);
    expect(aceptar(c, h)).toMatchObject({ ok: true, montos: { biDg: "33.64", igvDg: "6.04", noGravado: "46.91", total: "86.59" } });
  });
});

describe("R-RED ignora el XML convertido y sigue como hoy", () => {
  it("no toma del XML la columna que explicaría una diferencia mayor que el umbral", () => {
    const sin = compra({ biDg: "375.00", igvDg: "67.50", noGravado: "4.00", total: "450.00" });
    const hs = evaluar(con(sin, enUsd({ gravado: "100.00", igv: "18.00", noGravado: "2.00", total: "120.00" })));
    expect(regla(hs, "R-RED")).toMatchObject({ sugerencia: null, requiereConfirmacion: true });
    expect(regla(hs, "R-RED")).toEqual(regla(evaluar(sin), "R-RED"));
  });

  it("un céntimo de redondeo: total = suma, por umbral, igual que sin XML", () => {
    const sin = compra({ biDg: "375.11", igvDg: "67.54", total: "442.66" });
    const hs = evaluar(con(sin, enUsd({ gravado: "100.03", igv: "18.01", total: "118.04" })));
    expect(hs).toEqual(evaluar(sin));
    expect(regla(hs, "R-RED")).toMatchObject({ sugerencia: { tipo: "ajustar", valores: { total: "442.65" } } });
  });
});

describe("cuándo el XML en dólares no se convierte: como hoy", () => {
  const SIN_IGV = { biDg: "1000.00", total: "1000.00" };

  it("CA-16: compra en soles con XML en dólares, sin cambios", () => {
    const sin = compra(SIN_IGV, { moneda: "PEN", tipoCambio: null });
    expect(evaluar(con(sin, XML_ISC))).toEqual(evaluar(sin));
  });

  it.each([
    ["XML de otro comprobante", enUsd({ isc: "50.00", total: "50.00" }, { identidad: { ...XML_ISC.identidad, numero: "9999" } }), {}],
    ["monedas mezcladas", enUsd({ isc: "50.00", total: "50.00" }, { monedaUnica: false }), {}],
    ["la conversión desborda NUMERIC(14,2)", enUsd({ gravado: "999999999.99", isc: "50.00", total: "999999999.99" }), { tipoCambio: "9999.999" }],
    ["la suma convertida desborda", enUsd({ gravado: "200000000000.00", noGravado: "100000000000.00", isc: "50.00", total: "300000000050.00" }), {}],
    ["TC ilegible", XML_ISC, { tipoCambio: "abc" }],
    ["TC en cero", XML_ISC, { tipoCambio: "0.000" }],
  ] as const)("%s: los mismos hallazgos que sin XML", (_n, detalle, o) => {
    const sin = compra(SIN_IGV, o);
    const hs = evaluar(con(sin, detalle));
    expect(hs).toEqual(evaluar(sin));
    expect(regla(hs, "R-ISC")).toMatchObject({ sugerencia: { monto: "1000.00" } });
  });

  it("agregada «por confirmar» (montos en dólares): se compara en dólares, sin confirmación", () => {
    const c = con(compra({ biDg: "266.67", total: "266.67" }, { origen: "agregada" }), XML_ISC);
    expect(regla(evaluar(c), "R-ISC")).toMatchObject({ sugerencia: { monto: "50.00" }, requiereConfirmacion: false });
  });
});

describe("evaluarReglas: el XML convertido ya no es «en otra moneda»", () => {
  const dolares = (v: string): Money => Money.desde(v, "USD");
  const xmlUsd = xml({ moneda: "USD", gravado: dolares("100.00"), igv: dolares("18.00"), noGravado: dolares("0.00"), isc: dolares("0.00"), icbper: dolares("0.00"), total: dolares("118.00") });
  const avisos = (o: Parameters<typeof fila>[0]) => evaluarReglas([fila(o)], ctx()).avisos.map((a) => a.codigo);

  it("documento en dólares con montos en soles: sin aviso XML_MONEDA", () => {
    expect(avisos({ documento: USD, xml: xmlUsd })).toEqual([]);
  });

  it("documento en soles o TC inválido: sigue el aviso XML_MONEDA", () => {
    expect(avisos({ xml: xmlUsd })).toEqual(["XML_MONEDA"]);
    expect(avisos({ documento: { moneda: "USD", tipoCambio: "abc" }, xml: xmlUsd })).toEqual(["XML_MONEDA"]);
  });
});
