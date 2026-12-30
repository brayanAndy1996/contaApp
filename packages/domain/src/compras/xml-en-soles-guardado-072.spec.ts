// Spec 072 · corte 2 · A2: lo guardado en `compra_hallazgo`. (1) Toda sugerencia de un XML convertido se vuelve a leer igual y se acepta
// confirmando, también cuando R-MIX pide el gravado. (2) Lo guardado antes de la conversión se lee, pero no se aplica con montos
// equivocados. Cifras inventadas; RUC de los fixtures.
import { describe, expect, it } from "vitest";
import { detalleSanJuan } from "../../tests/ayudas/ubl";
import { EXPLICACION_GENERICA, aceptarSugerenciaGuardada, crearEvaluarCompras, detallarHallazgo } from "../index";
import type { CompraEvaluable, HallazgoGuardado, HallazgoJson } from "../index";
import type { DetalleXml } from "../ubl/index";

const RUC = "20700000011";
const PROVEEDOR = [{ tipo: "6", numero: RUC }];
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
const XML_CERO = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00" };

const enUsd = (t: Partial<DetalleXml["totales"]>): DetalleXml => detalleSanJuan({ moneda: "USD", totales: { ...XML_CERO, ...t } });
/** Compra del SIRE en dólares (TC 3.750) con los montos en soles. */
const compra = (montos: Partial<typeof CERO>, detalle: DetalleXml | null, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: "6", docNumero: RUC, tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
  moneda: "USD", tipoCambio: "3.750", origen: "sire", monedaMontos: null, clasificada: false,
  montos: { ...CERO, ...montos },
  xml: detalle === null ? null : { origen: "real", detalle },
  ...o,
});
const evaluar = (c: CompraEvaluable, marcado: boolean): HallazgoJson[] =>
  crearEvaluarCompras(PROVEEDOR, { xmlSimuladoEnReglas: false, proveedoresIsc: marcado ? PROVEEDOR : [] })(c);
const vista = (h: HallazgoGuardado) => detallarHallazgo(h, { tipo: "01", emision: "2026-10-02" });
const aceptar = (c: CompraEvaluable, h: HallazgoGuardado, o: { gravado?: string; confirmar?: boolean; enMasa?: boolean } = {}) =>
  aceptarSugerenciaGuardada({
    compra: c, hallazgo: h, proveedoresConocidos: PROVEEDOR, proveedoresIsc: PROVEEDOR,
    confirmar: o.confirmar ?? true, dato: o.gravado === undefined ? undefined : { gravado: o.gravado }, enMasa: o.enMasa ?? false,
  });

describe("lo guardado con conversión se explica igual y se acepta confirmando", () => {
  const MIXTA = { biDg: "80.55", igvDg: "6.04", total: "86.59" };

  it.each([
    [
      "R-MIX, el IGV del XML es otro", "R-MIX", MIXTA, enUsd({ gravado: "8.97", igv: "1.80", noGravado: "12.51", total: "23.28" }),
      "33.64", "; el IGV del XML (6.75, de US$ 1.80 con TC 3.750) es distinto: confirma el monto", { biDg: "33.64", noGravado: "46.91" },
    ],
    [
      "R-MIX, el gravado del XML no da ese IGV", "R-MIX", MIXTA, enUsd({ gravado: "15.00", igv: "1.61", noGravado: "6.48", total: "23.09" }),
      "33.64", "; el gravado del XML (56.25, de US$ 15.00 con TC 3.750) no produce ese IGV: confirma el monto", { biDg: "33.64", noGravado: "46.91" },
    ],
    [
      "R-MIX, base en dos destinos", "R-MIX", { ...MIXTA, biDng: "10.00", igvDng: "1.80", total: "98.39" },
      enUsd({ gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" }),
      "33.64", "; el XML (gravado 33.64, de US$ 8.97 con TC 3.750) no separa por destino: confirma el monto", { biDg: "33.64", noGravado: "46.91" },
    ],
    [
      "R-ISC de un proveedor marcado", "R-ISC", { biDg: "1000.00", igvDg: "180.00", total: "1180.00" }, enUsd({ gravado: "216.67", igv: "48.00", isc: "50.00", total: "314.67" }),
      undefined, "Proveedor emisor de ISC: el XML indica ISC 187.50, de US$ 50.00 con TC 3.750", { biDg: "812.50", isc: "187.50" },
    ],
    [
      "R-ICB desde la base, un céntimo por debajo del gravado del XML", "R-ICB", { biDg: "376.87", igvDg: "67.50", total: "444.37" },
      enUsd({ gravado: "100.00", igv: "18.00", icbper: "0.50", total: "118.50" }),
      undefined, "El XML indica ICBPER 1.88, de US$ 0.50 con TC 3.750: 1.88 no está en su columna", { biDg: "374.99", icbper: "1.88" },
    ],
  ])("%s", (_n, regla, montos, detalle, gravado, explicacion, esperado) => {
    const c = compra(montos, detalle);
    const h = JSON.parse(JSON.stringify(evaluar(c, regla === "R-ISC").find((x) => x.regla === regla))) as HallazgoJson;
    expect(h.requiereConfirmacion).toBe(true);
    expect(vista(h).explicacion.endsWith(explicacion)).toBe(true);
    expect(aceptar(c, h, gravado === undefined ? {} : { gravado })).toMatchObject({ ok: true, montos: esperado });
  });

  it("R-MIX: si el gravado del XML es toda la base salvo un céntimo, no se separa nada", () => {
    // Con la tolerancia de R-5 (±0.07) valen gravados de 36.87 a 37.69: el del XML (10.05 → 37.69) es la base menos un céntimo.
    const montos = { biDg: "37.70", igvDg: "6.71", total: "44.41" };
    const mix = (detalle: DetalleXml | null) => evaluar(compra(montos, detalle), false).find((x) => x.regla === "R-MIX");
    expect(mix(null)).toMatchObject({ sugerencia: { max: "37.69" } });
    expect(mix(enUsd({ gravado: "10.05", igv: "1.79", total: "11.84" }))).toMatchObject({ sugerencia: null, requiereConfirmacion: true });
  });

  it.each([null, 5, { cifra: "total", dolares: "50.00", tipoCambio: "3.750" }, { cifra: "isc", dolares: 50, tipoCambio: "3.750" }, { cifra: "isc", dolares: "50.00" }])(
    "conversión ilegible %j: explicación genérica y no se aplica",
    (conversion) => {
      const c = compra({ biDg: "1000.00", total: "1000.00" }, enUsd({ gravado: "216.67", isc: "50.00", total: "266.67" }));
      const [h] = evaluar(c, false);
      const roto = { ...h!, sugerencia: { ...(h!.sugerencia as object), conversion } };
      expect(vista(roto).explicacion).toBe(EXPLICACION_GENERICA);
      expect(aceptar(c, roto)).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
    },
  );
});

describe("lo guardado antes de la conversión se lee, pero no se aplica", () => {
  const SIN_IGV = { biDg: "1000.00", total: "1000.00" };
  const XML_ISC = enUsd({ gravado: "216.67", isc: "50.00", total: "266.67" });
  const lecturas = { biDg: "1000.00", igvDg: "0.00", biDgng: "0.00", biDng: "0.00", isc: "0.00" };

  it("corte 1 (como sin XML: mover toda la base): se muestra y al aceptar pide revisar de nuevo", () => {
    const [h] = evaluar(compra(SIN_IGV, null), false);
    expect(vista(h!)).toMatchObject({ destino: "DG", explicacion: "Base gravada 1000.00 con IGV 0: posible ISC" });
    expect(aceptar(compra(SIN_IGV, XML_ISC), h!)).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });

  // Antes de la 072: 50.00 «respaldado» y sin confirmación, con los dólares del XML tomados por soles.
  const anterior: HallazgoGuardado = {
    regla: "R-ISC", sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto: "50.00" }, lecturas, requiereConfirmacion: false,
  };

  it.each([
    ["una por una", XML_ISC, false],
    ["en lote", XML_ISC, true],
  ])("anterior a la 072, %s: nunca mueve 50.00 en una fila en soles", (_n, detalle, enMasa) => {
    expect(aceptar(compra(SIN_IGV, detalle), anterior, { enMasa })).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });

  it("control: con el XML en soles, y en una compra en soles, lo respaldado se sigue aplicando", () => {
    const enSoles = { ...XML_ISC, moneda: "PEN" } as DetalleXml;
    for (const c of [compra(SIN_IGV, enSoles), compra(SIN_IGV, enSoles, { moneda: "PEN", tipoCambio: null })]) {
      expect(aceptar(c, anterior, { enMasa: true })).toMatchObject({ ok: true, montos: { biDg: "950.00", isc: "50.00" } });
    }
  });
});
