// Spec 058b · B2: lo que B1 dejó sin definir, decidido por el orquestador (plan 058b, «Decisiones de B2»). Cifras a mano.
import { describe, expect, it } from "vitest";
import { corregirCompra } from "../index";
import type { CambiosCorreccion, CompraCorregible, CompraCorregida, MontosComprobante } from "../index";
import { montosDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";

/** SIRE en dólares, TC 3.700 y soles intactos salvo que se diga otra cosa; sin `total`, la suma. */
function compra(columnas: Columnas, over: Partial<CompraCorregible> = {}, total?: string): CompraCorregible {
  const j = montosDe("PEN", columnas).toJSON();
  const montos = { ...j.columnas, total: total ?? j.total };
  return {
    origen: "sire",
    periodo: "202701",
    tipoDoc: "01",
    fecha: "2026-12-28",
    moneda: "USD",
    tipoCambio: "3.700",
    monedaMontos: null,
    montos,
    estadoMontos: "en_soles",
    totalReferencia: montos.total,
    ...over,
  };
}
const SIN_TC: Partial<CompraCorregible> = { tipoCambio: null, totalReferencia: null };
const PEN: Partial<CompraCorregible> = { moneda: "PEN", tipoCambio: null, totalReferencia: null };
const INVALIDA = { ok: false, rechazo: "solicitud_invalida" };

function bien(c: CompraCorregible, cambios: CambiosCorreccion): CompraCorregida {
  const r = corregirCompra(c, cambios);
  if (!r.ok) throw new Error(`rechazada: ${r.rechazo}`);
  return r;
}
const cifras = (m: MontosComprobante | null) => [m?.moneda, m?.obtener("biDg").toString(), m?.obtener("igvDg").toString(), m?.total.toString()];

describe("decisión 1: convertir una fila sin TC cuyo total no cuadra", () => {
  const c = compra({ biDg: "100.00", igvDg: "18.00" }, SIN_TC, "118.01");

  it("«convertir»: el total es la suma, como en una fila con TC", () => {
    const r = bien(c, { tipoCambio: "3.750", soles: "convertir" });
    expect(cifras(r.dolares)).toEqual(["USD", "100.00", "18.00", "118.00"]);
    expect(cifras(r.montos)).toEqual(["PEN", "375.00", "67.50", "442.50"]);
  });

  it("«mantener» no toca ni el total", () => {
    expect(cifras(bien(c, { tipoCambio: "3.750", soles: "mantener" }).montos)).toEqual(["PEN", "100.00", "18.00", "118.01"]);
  });
});

describe("decisión 2: una elección que la fila no pide se rechaza", () => {
  const c = compra({ biDg: "370.00", igvDg: "66.60" });

  it.each<[string, CompraCorregible, CambiosCorreccion]>([
    ["«mantener» en una fila que se recalcula sola", c, { tipoCambio: "3.750", soles: "mantener" }],
    ["«mantener» con solo la fecha", c, { fecha: "2027-01-05", soles: "mantener" }],
    ["«convertir» con solo la fecha", c, { fecha: "2027-01-05", soles: "convertir" }],
    ["«mantener» en soles que nunca tuvieron TC", { ...c, ...SIN_TC, monedaMontos: "PEN" }, { tipoCambio: "3.750", soles: "mantener" }],
    ["«convertir» en soles que nunca tuvieron TC", { ...c, ...SIN_TC, monedaMontos: "PEN" }, { tipoCambio: "3.750", soles: "convertir" }],
  ])("%s", (_n, fila, cambios) => {
    expect(corregirCompra(fila, cambios)).toEqual(INVALIDA);
  });

  it("«convertir» en una fila que se recalcula sola da lo mismo que no elegir", () => {
    expect(bien(c, { tipoCambio: "3.750", soles: "convertir" })).toEqual(bien(c, { tipoCambio: "3.750" }));
  });

  it("con TC pero sin total de referencia no consta que los soles estén intactos: pide elegir", () => {
    expect(corregirCompra({ ...c, totalReferencia: null }, { tipoCambio: "3.750" })).toEqual({
      ok: false,
      rechazo: "requiere_eleccion_soles",
      motivo: "soles_editados",
    });
  });
});

describe("decisión 3: `igv_no_cuadra` solo si cuadraba y deja de cuadrar", () => {
  it("si ya no cuadraba, no avisa", () => {
    const r = bien(compra({ biDg: "100.00", igvDg: "12.00" }, PEN), { fecha: "2027-01-05" });
    expect(r.cuadre.cuadra).toBe(false);
    expect(r.avisos).toEqual([]);
  });

  it("se mira por destino: DG ya no cuadraba y DNG deja de cuadrar", () => {
    const r = bien(compra({ biDg: "100.00", igvDg: "12.00", biDng: "100.00", igvDng: "10.50" }, PEN), { fecha: "2027-01-05" });
    expect(r.avisos).toEqual(["igv_no_cuadra"]);
  });

  it("también al cambiar solo el TC, si la tolerancia nueva ya no alcanza (0.07 a 3.700; 0.03 a 1.000)", () => {
    const c = compra({ biDg: "100.00", igvDg: "18.05" }, { totalReferencia: "118.00" });
    expect(bien(c, { tipoCambio: "1.000", soles: "mantener" }).avisos).toEqual(["igv_no_cuadra"]);
  });
});

describe("decisión 4: un monto que no cabe en NUMERIC(14,2)", () => {
  it.each<[string, CompraCorregible, CambiosCorreccion]>([
    ["al multiplicar por el TC nuevo", compra({ noGravado: "999999999999.99" }, { tipoCambio: "1.000" }), { tipoCambio: "9.999" }],
    ["al dividir por un TC menor que 1", compra({ noGravado: "999999999999.99" }, { tipoCambio: "0.375" }), { tipoCambio: "3.750" }],
    ["sin TC, al convertir", compra({ noGravado: "-999999999999.99" }, SIN_TC), { tipoCambio: "3.750", soles: "convertir" }],
    [
      "solo la suma",
      compra({ biDg: "300000000000.00", noGravado: "300000000000.00" }, { tipoCambio: "1.000" }),
      { tipoCambio: "2.000" },
    ],
  ])("%s", (_n, fila, cambios) => {
    expect(corregirCompra(fila, cambios)).toEqual(INVALIDA);
  });

  it("el mayor monto que cabe sí entra", () => {
    const r = bien(compra({ noGravado: "499999999999.99" }, { tipoCambio: "1.000" }), { tipoCambio: "2.000" });
    expect(r.montos.total.toString()).toBe("999999999999.98");
  });
});

it("el TC corregido sale con 3 decimales, como se guarda y se envía", () => {
  expect(bien(compra({ biDg: "370.00", igvDg: "66.60" }), { tipoCambio: "3.75" }).tipoCambio).toBe("3.750");
});

it("un error que no es de dinero no se disfraza de rechazo", () => {
  expect(() => corregirCompra(null as unknown as CompraCorregible, { fecha: "2027-01-05" })).toThrow(TypeError);
});
