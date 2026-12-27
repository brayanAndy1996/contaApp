// Spec 058b · B1 (rojo). Corregir la fecha y el tipo de cambio de una compra (R-5 a R-9; CA-6 a CA-10 y CA-14; casos mixta
// 21.48/1.61 y redondeo USD). Las cifras están calculadas a mano: soles ÷ TC anterior = dólares a 2 decimales, × TC nuevo,
// por columna, mitad alejándose de cero; el total es la suma.
//
// Contrato que fija esta prueba para B2 (plan 058b), `compras/corregir.ts`, exportado por `compras/index.ts`:
//   corregirCompra(c: CompraCorregible, cambios: { fecha?; tipoCambio?; soles?: "convertir" | "mantener" }): ResultadoCorreccion
//   CompraCorregible = MontosGuardados (origen, moneda, tipoCambio, monedaMontos) + { periodo: AAAAMM; tipoDoc; fecha;
//     datosOficiales?; montos: las 10 columnas y el total como cadenas, en la moneda de `monedaDeMontos` (como CompraEvaluable);
//     estadoMontos: "en_soles" | "por_confirmar" | "por_revisar"; totalReferencia: string | null (total de la primera versión en
//     soles con el mismo TC; null si no la hay) }
//   { ok: true; fecha; tipoCambio: string | null; montos: MontosComprobante; monedaMontos: "PEN" | null;
//     dolares: MontosComprobante | null; cuadre: CuadreEdicion; avisos: ("igv_no_cuadra" | "revisa_tipo_cambio")[] }
//   | { ok: false; rechazo: "solicitud_invalida" | "montos_sin_confirmar" }
//   | { ok: false; rechazo: "requiere_eleccion_soles"; motivo: "sin_tc" | "soles_editados" }
// Se lee por nombre del índice del paquete para que el typecheck no dependa de que ya exista.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { COLUMNAS_COMPRA, convertirAPen, TipoCambio } from "../index";
import type { ColumnaCompra, CuadreEdicion, MontosComprobante } from "../index";
import * as Publico from "../index";
import { montosDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";

type Montos = Readonly<Record<ColumnaCompra | "total", string>>;

interface Compra {
  readonly origen: "sire" | "agregada";
  readonly periodo: string;
  readonly tipoDoc: string;
  readonly fecha: string;
  readonly moneda: "PEN" | "USD";
  readonly tipoCambio: string | null;
  readonly monedaMontos: "PEN" | null;
  readonly montos: Montos;
  readonly estadoMontos: "en_soles" | "por_confirmar" | "por_revisar";
  readonly totalReferencia: string | null;
}

interface Cambios {
  readonly fecha?: string;
  readonly tipoCambio?: string;
  readonly soles?: "convertir" | "mantener";
}

interface Correccion {
  readonly ok: true;
  readonly fecha: string;
  readonly tipoCambio: string | null;
  readonly montos: MontosComprobante;
  readonly monedaMontos: "PEN" | null;
  readonly dolares: MontosComprobante | null;
  readonly cuadre: CuadreEdicion;
  readonly avisos: readonly string[];
}

type Resultado =
  | Correccion
  | { readonly ok: false; readonly rechazo: "solicitud_invalida" | "montos_sin_confirmar" }
  | { readonly ok: false; readonly rechazo: "requiere_eleccion_soles"; readonly motivo: "sin_tc" | "soles_editados" };

function corregir(c: Compra, cambios: Cambios): Resultado {
  const f = (Publico as Record<string, unknown>)["corregirCompra"];
  if (typeof f !== "function") throw new Error("@contapp/domain aun no exporta corregirCompra (implementacion pendiente, B2)");
  return (f as (c: Compra, cambios: Cambios) => Resultado)(c, cambios);
}

function bien(c: Compra, cambios: Cambios): Correccion {
  const r = corregir(c, cambios);
  expect(r).toMatchObject({ ok: true });
  return r as Correccion;
}

/** Las 10 columnas y el total como cadenas; sin `total`, la suma. */
function montos(columnas: Columnas, total?: string): Montos {
  const j = montosDe("PEN", columnas).toJSON();
  return { ...j.columnas, total: total ?? j.total };
}

/** Moneda, total y solo las columnas distintas de 0.00. */
function cifras(m: MontosComprobante): Record<string, string> {
  const j = m.toJSON();
  const usadas = Object.entries(j.columnas).filter(([, v]) => v !== "0.00");
  return { moneda: j.moneda, ...Object.fromEntries(usadas), total: j.total };
}

/** Fila del SIRE en dólares, con TC 3.700 y los montos en soles (US$ 100.00 + 18.00). */
function sire(over: Partial<Compra> & { columnas?: Columnas; total?: string } = {}): Compra {
  const { columnas = { biDg: "370.00", igvDg: "66.60" }, total, ...resto } = over;
  const m = montos(columnas, total);
  return {
    origen: "sire",
    periodo: "202610",
    tipoDoc: "01",
    fecha: "2026-10-05",
    moneda: "USD",
    tipoCambio: "3.700",
    monedaMontos: null,
    montos: m,
    estadoMontos: "en_soles",
    totalReferencia: m.total,
    ...resto,
  };
}

/** Fila en dólares del SIRE que no publicó el TC: sus montos están en dólares. */
const sinTc = (over: Parameters<typeof sire>[0] = {}): Compra =>
  sire({ columnas: { biDg: "100.00", igvDg: "18.00" }, tipoCambio: null, totalReferencia: null, ...over });

const enSoles = (columnas: Columnas, over: Parameters<typeof sire>[0] = {}): Compra =>
  sire({ columnas, moneda: "PEN", tipoCambio: null, totalReferencia: null, ...over });

/** La compra tal como queda tras una corrección, con ella misma como referencia del TC. */
function despues(c: Compra, r: Correccion): Compra {
  const j = r.montos.toJSON();
  const m: Montos = { ...j.columnas, total: j.total };
  return { ...c, fecha: r.fecha, tipoCambio: r.tipoCambio, monedaMontos: r.monedaMontos, montos: m, totalReferencia: m.total };
}

describe("CA-6 (P-8): corregir el TC recalcula los soles", () => {
  it("SIRE 370.00 + 66.60, de 3.700 a 3.750 → 375.00 + 67.50 = 442.50, con sus dólares y la marca PEN", () => {
    const r = bien(sire(), { tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "375.00", igvDg: "67.50", total: "442.50" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(r).toMatchObject({ fecha: "2026-10-05", tipoCambio: "3.750", monedaMontos: "PEN", avisos: [] });
    expect(r.cuadre.cuadra).toBe(true);
  });

  it("agregada 375.11 + 67.54, de 3.750 a 3.700 → 370.11 + 66.64; de vuelta, 442.65", () => {
    const c = sire({
      origen: "agregada",
      columnas: { biDg: "375.11", igvDg: "67.54" },
      tipoCambio: "3.750",
      monedaMontos: "PEN",
    });
    const ida = bien(c, { tipoCambio: "3.700" });
    expect(cifras(ida.montos)).toEqual({ moneda: "PEN", biDg: "370.11", igvDg: "66.64", total: "436.75" });
    expect(cifras(ida.dolares!)).toEqual({ moneda: "USD", biDg: "100.03", igvDg: "18.01", total: "118.04" });
    const vuelta = bien(despues(c, ida), { tipoCambio: "3.750" });
    expect(cifras(vuelta.montos)).toEqual({ moneda: "PEN", biDg: "375.11", igvDg: "67.54", total: "442.65" });
  });

  it("redondeo USD (F001-4062): el total es la suma, 0.56 + 0.11 = 0.67, no 0.18 × 3.750 = 0.68", () => {
    const r = bien(sire({ columnas: { biDg: "0.50", igvDg: "0.10" }, tipoCambio: "3.300" }), { tipoCambio: "3.750" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "0.15", igvDg: "0.03", total: "0.18" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "0.56", igvDg: "0.11", total: "0.67" });
  });

  it.each([
    ["positivo", "0.30", "0.13"],
    ["negativo (nota)", "-0.30", "-0.13"],
  ])("mitad exacta, %s: %s soles a TC 3.000 son 0.10 dólares, y × 1.250 = 0.125 → %s", (_n, antes, esperado) => {
    const c = sire({ tipoDoc: antes.startsWith("-") ? "07" : "01", columnas: { noGravado: antes }, tipoCambio: "3.000" });
    const r = bien(c, { tipoCambio: "1.250" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", noGravado: esperado, total: esperado });
  });

  it("nota de crédito: los mismos céntimos en negativo", () => {
    const r = bien(sire({ tipoDoc: "07", columnas: { biDg: "-370.00", igvDg: "-66.60" } }), { tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "-375.00", igvDg: "-67.50", total: "-442.50" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "-100.00", igvDg: "-18.00", total: "-118.00" });
  });

  it("mixta 21.48 / 1.61 en dólares: 79.48 + 5.96 a 3.700 pasan a 80.55 + 6.04 = 86.59 a 3.750", () => {
    const r = bien(sire({ columnas: { biDg: "79.48", igvDg: "5.96" } }), { tipoCambio: "3.750" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "21.48", igvDg: "1.61", total: "23.09" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "80.55", igvDg: "6.04", total: "86.59" });
  });

  it("mixta ya separada (8.97 + 1.61 + 12.51): se recalcula por columna", () => {
    const r = bien(sire({ columnas: { biDg: "33.19", igvDg: "5.96", noGravado: "46.29" } }), { tipoCambio: "3.750" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "8.97", igvDg: "1.61", noGravado: "12.51", total: "23.09" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "33.64", igvDg: "6.04", noGravado: "46.91", total: "86.59" });
  });

  it("un total que no cuadra (436.61 frente a 436.60): al recalcular, el total es la suma", () => {
    const r = bien(sire({ total: "436.61" }), { tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "375.00", igvDg: "67.50", total: "442.50" });
  });

  it("montos movidos de columna sin cambiar el total: recalcula sin pedir elección", () => {
    const c = sire({ columnas: { biDg: "270.00", igvDg: "66.60", noGravado: "100.00" }, totalReferencia: "436.60" });
    const r = bien(c, { tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "273.64", igvDg: "67.50", noGravado: "101.36", total: "442.50" });
  });
});

describe("CA-14 (P-11): los soles ya se corrigieron a mano", () => {
  const editada = sire({ columnas: { biDg: "375.00", igvDg: "67.50" }, totalReferencia: "436.60" });

  it("sin elegir, pide la elección y no devuelve montos", () => {
    expect(corregir(editada, { tipoCambio: "3.750" })).toEqual({
      ok: false,
      rechazo: "requiere_eleccion_soles",
      motivo: "soles_editados",
    });
  });

  it("«Dejar los soles»: 375.00 + 67.50 con TC 3.750 y sin dólares", () => {
    const r = bien(editada, { tipoCambio: "3.750", soles: "mantener" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "375.00", igvDg: "67.50", total: "442.50" });
    expect(r).toMatchObject({ tipoCambio: "3.750", monedaMontos: "PEN", dolares: null });
  });

  it("«Recalcular»: 101.35 + 18.24 dólares × 3.750 → 380.06 + 68.40 = 448.46", () => {
    const r = bien(editada, { tipoCambio: "3.750", soles: "convertir" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "101.35", igvDg: "18.24", total: "119.59" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "380.06", igvDg: "68.40", total: "448.46" });
    expect(r).toMatchObject({ tipoCambio: "3.750", monedaMontos: "PEN" });
  });

  it("también en una agregada en soles", () => {
    const c: Compra = { ...editada, origen: "agregada", monedaMontos: "PEN" };
    expect(corregir(c, { tipoCambio: "3.750" })).toMatchObject({ ok: false, motivo: "soles_editados" });
  });

  it("también en una nota de crédito, y «Recalcular» conserva el signo", () => {
    const c = sire({ tipoDoc: "07", columnas: { biDg: "-375.00", igvDg: "-67.50" }, totalReferencia: "-436.60" });
    expect(corregir(c, { tipoCambio: "3.750" })).toMatchObject({ ok: false, motivo: "soles_editados" });
    const r = bien(c, { tipoCambio: "3.750", soles: "convertir" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "-380.06", igvDg: "-68.40", total: "-448.46" });
  });
});

describe("CA-7: SIRE en dólares sin TC", () => {
  it("sin elegir, pide la elección", () => {
    expect(corregir(sinTc(), { tipoCambio: "3.750" })).toEqual({ ok: false, rechazo: "requiere_eleccion_soles", motivo: "sin_tc" });
  });

  it("«Convertir a soles»: 375.00 + 67.50", () => {
    const r = bien(sinTc(), { tipoCambio: "3.750", soles: "convertir" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "375.00", igvDg: "67.50", total: "442.50" });
    expect(cifras(r.dolares!)).toEqual({ moneda: "USD", biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(r).toMatchObject({ tipoCambio: "3.750", monedaMontos: "PEN" });
  });

  it("«Ya están en soles»: 100.00 + 18.00 sin tocar, marcados PEN", () => {
    const r = bien(sinTc(), { tipoCambio: "3.750", soles: "mantener" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(r).toMatchObject({ tipoCambio: "3.750", monedaMontos: "PEN", dolares: null });
  });

  it("nota de crédito sin TC: «Convertir» en negativo", () => {
    const c = sinTc({ tipoDoc: "07", columnas: { biDg: "-100.03", igvDg: "-18.01" } });
    const r = bien(c, { tipoCambio: "3.750", soles: "convertir" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "-375.11", igvDg: "-67.54", total: "-442.65" });
  });

  it("si los soles ya están confirmados sin TC anterior, solo cambia el TC", () => {
    const r = bien(sinTc({ monedaMontos: "PEN" }), { tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(r).toMatchObject({ tipoCambio: "3.750", monedaMontos: "PEN", dolares: null });
  });

  it("corregir solo la fecha no pide elección ni cambia los dólares", () => {
    const r = bien(sinTc(), { fecha: "2026-10-06" });
    expect(cifras(r.montos)).toEqual({ moneda: "USD", biDg: "100.00", igvDg: "18.00", total: "118.00" });
    expect(r).toMatchObject({ fecha: "2026-10-06", tipoCambio: null, monedaMontos: null, dolares: null });
  });
});

describe("CA-8: «por confirmar» y «por revisar»", () => {
  const porConfirmar = sinTc({ origen: "agregada", tipoCambio: "3.750", estadoMontos: "por_confirmar" });
  const porRevisar = sire({ columnas: { biDg: "375.00", igvDg: "67.50" }, totalReferencia: "436.60", estadoMontos: "por_revisar" });

  describe.each([
    ["por confirmar", porConfirmar],
    ["por revisar", porRevisar],
  ])("%s", (_n, c) => {
    it.each<Cambios>([
      { tipoCambio: "3.800" },
      { tipoCambio: "3.800", soles: "convertir" },
      { tipoCambio: "3.800", soles: "mantener" },
      { tipoCambio: "3.800", fecha: "2026-10-06" },
    ])("el TC se rechaza: %j", (cambios) => {
      expect(corregir(c, cambios)).toEqual({ ok: false, rechazo: "montos_sin_confirmar" });
    });

    it("la fecha se guarda, sin tocar TC, montos ni marca", () => {
      const r = bien(c, { fecha: "2026-10-06" });
      expect(r).toMatchObject({ fecha: "2026-10-06", tipoCambio: c.tipoCambio, monedaMontos: null, dolares: null });
      expect({ ...r.montos.toJSON().columnas, total: r.montos.toJSON().total }).toEqual(c.montos);
    });

    it("repetir el TC vigente junto a la fecha no es corregirlo", () => {
      expect(corregir(c, { fecha: "2026-10-06", tipoCambio: c.tipoCambio! })).toMatchObject({ ok: true });
    });
  });
});

describe("CA-9 (P-9): corregir la fecha", () => {
  const de202701 = { periodo: "202701", fecha: "2027-01-05" } as const;

  it("de 2027-01-05 a 2026-12-28, el IGV 10.50 pasa a cuadrar; montos iguales y sin avisos", () => {
    const c = enSoles({ biDg: "100.00", igvDg: "10.50" }, de202701);
    const r = bien(c, { fecha: "2026-12-28" });
    expect(r).toMatchObject({ fecha: "2026-12-28", tipoCambio: null, dolares: null, avisos: [] });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "100.00", igvDg: "10.50", total: "110.50" });
    expect(r.cuadre.cuadra).toBe(true);
  });

  it("al revés, avisa que el IGV dejó de cuadrar, sin bloquear ni tocar montos", () => {
    const c = enSoles({ biDg: "100.00", igvDg: "10.50" }, { periodo: "202701", fecha: "2026-12-28" });
    const r = bien(c, { fecha: "2027-01-05" });
    expect(r.avisos).toEqual(["igv_no_cuadra"]);
    expect(r.cuadre.cuadra).toBe(false);
    expect(r.cuadre.celdas.find((x) => x.columna === "igvDg")?.explicacion).toBe("10.50 no es 18 % ni 15 % de 100.00");
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "100.00", igvDg: "10.50", total: "110.50" });
  });

  const usd = (tipoDoc: string): Compra =>
    sire({ ...de202701, tipoDoc, columnas: { biDg: "370.00", igvDg: "38.85" } });

  it("en dólares avisa «revisa el TC»; TC y montos no cambian", () => {
    const r = bien(usd("01"), { fecha: "2026-12-28" });
    expect(r.avisos).toEqual(["revisa_tipo_cambio"]);
    expect(r).toMatchObject({ tipoCambio: "3.700", monedaMontos: null, dolares: null });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "370.00", igvDg: "38.85", total: "408.85" });
  });

  it.each(["07", "08", "87", "88"])("en una nota (%s) no avisa «revisa el TC»", (tipoDoc) => {
    expect(bien(usd(tipoDoc), { fecha: "2026-12-28" }).avisos).not.toContain("revisa_tipo_cambio");
  });

  it("si se corrige también el TC, no avisa «revisa el TC»", () => {
    const r = bien(usd("01"), { fecha: "2026-12-28", tipoCambio: "3.750" });
    expect(r.avisos).toEqual([]);
    expect(r).toMatchObject({ fecha: "2026-12-28", tipoCambio: "3.750" });
    expect(cifras(r.montos)).toEqual({ moneda: "PEN", biDg: "375.00", igvDg: "39.38", total: "414.38" });
  });

  it("si el TC enviado es el vigente, sí avisa", () => {
    expect(bien(usd("01"), { fecha: "2026-12-28", tipoCambio: "3.700" }).avisos).toEqual(["revisa_tipo_cambio"]);
  });

  it("mixta 21.48 / 1.61 con un total que no cuadra: cambiar la fecha deja montos y total idénticos", () => {
    const c = enSoles({ biDg: "21.48", igvDg: "1.61" }, { total: "23.10" });
    const r = bien(c, { fecha: "2026-09-30" });
    expect({ ...r.montos.toJSON().columnas, total: r.montos.toJSON().total }).toEqual(c.montos);
    expect(r.cuadre.cuadra).toBe(false);
  });
});

describe("CA-10: validación (R-6)", () => {
  const c = sire({ periodo: "202701", fecha: "2027-01-05" });
  const invalida = { ok: false, rechazo: "solicitud_invalida" };

  it.each(["2027-02-01", "2027-03-15", "1999-12-31", "2026-02-30", "2027-1-5", "28/12/2026", ""])("fecha %j en 202701", (fecha) => {
    expect(corregir(c, { fecha })).toEqual(invalida);
  });

  it.each(["0", "0.000", "0.375", "0.999", "10.000", "3.7501", "", "abc", "3,750", "-3.750"])("TC %j", (tipoCambio) => {
    expect(corregir(c, { tipoCambio })).toEqual(invalida);
  });

  it("un TC en un documento en soles", () => {
    expect(corregir(enSoles({ biDg: "100.00", igvDg: "18.00" }), { tipoCambio: "3.750" })).toEqual(invalida);
  });

  it.each<Cambios>([{}, { fecha: "2027-01-05" }, { tipoCambio: "3.7" }, { fecha: "2027-01-05", tipoCambio: "3.700" }, { soles: "mantener" }])(
    "sin cambios: %j",
    (cambios) => {
      expect(corregir(c, cambios)).toEqual(invalida);
    },
  );

  it.each(["2000-01-01", "2027-01-31"])("la fecha %s entra en 202701", (fecha) => {
    expect(bien(c, { fecha }).fecha).toBe(fecha);
  });

  it("el fin de periodo es el último día del mes: 2028-02-29 entra en 202802", () => {
    expect(bien(enSoles({ noGravado: "10.00" }, { periodo: "202802" }), { fecha: "2028-02-29" }).fecha).toBe("2028-02-29");
  });

  it.each([
    ["1.000", "100.00", "18.00", "118.00"],
    ["9.999", "999.90", "179.98", "1179.88"],
  ])("el TC %s entra", (tipoCambio, biDg, igvDg, total) => {
    expect(cifras(bien(c, { tipoCambio }).montos)).toEqual({ moneda: "PEN", biDg, igvDg, total });
  });

  it("no muta la compra ni los cambios", () => {
    const compra = Object.freeze({ ...c, montos: Object.freeze({ ...c.montos }) });
    expect(() => bien(compra, Object.freeze({ tipoCambio: "3.750" }))).not.toThrow();
  });
});

describe("propiedad: corregir varias veces no mueve los dólares (TC de 1.000 a 9.999)", () => {
  /** Céntimos → cadena de Money. */
  const texto = (c: bigint): string => {
    const a = c < 0n ? -c : c;
    return `${c < 0n ? "-" : ""}${a / 100n}.${(a % 100n).toString().padStart(2, "0")}`;
  };
  /** Oráculo: céntimos × (TC en milésimos) / 1000, mitad alejándose de cero. */
  const aSoles = (centimos: bigint, milesimos: number): bigint => {
    const n = centimos * BigInt(milesimos);
    const r = ((n < 0n ? -n : n) + 500n) / 1000n;
    return n < 0n ? -r : r;
  };
  const tcTexto = (m: number): string => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, "0")}`;
  const centimos = fc.bigInt({ min: 0n, max: 5_000_000_000n });
  const tc = fc.integer({ min: 1000, max: 9999 });

  it("tras cada corrección salen los dólares de partida y los soles del TC nuevo", () => {
    fc.assert(
      fc.property(centimos, centimos, fc.boolean(), fc.uniqueArray(tc, { minLength: 2, maxLength: 5 }), (bi, igv, nota, tcs) => {
        const signo = nota ? -1n : 1n;
        const usd = { biDg: signo * bi, igvDg: signo * igv };
        const soles = (m: number): Columnas => ({ biDg: texto(aSoles(usd.biDg, m)), igvDg: texto(aSoles(usd.igvDg, m)) });
        const dolares = montosDe("USD", { biDg: texto(usd.biDg), igvDg: texto(usd.igvDg) });
        const primero = tcs[0]!;
        // El oráculo coincide con la conversión de 010.
        expect(convertirAPen(dolares, TipoCambio.desde(tcTexto(primero))).toJSON()).toEqual(montosDe("PEN", soles(primero)).toJSON());
        let actual = sire({ tipoDoc: nota ? "07" : "01", columnas: soles(primero), tipoCambio: tcTexto(primero) });
        for (const m of tcs.slice(1)) {
          const r = bien(actual, { tipoCambio: tcTexto(m) });
          expect(r.dolares!.toJSON()).toEqual(dolares.toJSON());
          expect(r.montos.toJSON()).toEqual(montosDe("PEN", soles(m)).toJSON());
          for (const col of COLUMNAS_COMPRA) if (col !== "biDg" && col !== "igvDg") expect(r.montos.obtener(col).esCero()).toBe(true);
          actual = despues(actual, r);
        }
      }),
      { seed: 20261227, numRuns: 300 },
    );
  });
});
