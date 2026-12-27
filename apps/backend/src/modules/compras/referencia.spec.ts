// Spec 058b · B5: con qué total se compara el vigente para saber si los soles se corrigieron a mano (R-7, P-11).
import type { DetalleCompraLeido, VersionHistorialCompra } from "@contapp/db";
import { corregirCompra, type EleccionSoles, type ResultadoCorreccion } from "@contapp/domain";
import { describe, expect, it } from "vitest";
import { partidaDeSoles, totalDeReferencia } from "./referencia.js";
import { montosACadenas } from "./transformar.js";

type Marca = "PEN" | null;
interface V {
  accion: string;
  total: string;
  tc: string | null;
  marca: Marca;
}
type Fila = Pick<DetalleCompraLeido, "compra" | "versiones">;

const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00",
};
const v = (accion: string, total: string, tc: string | null, marca: Marca): V => ({ accion, total, tc, marca });
/** La última versión es la vigente. */
function fila(origen: "sire" | "agregada", vs: V[]): Fila {
  const versiones = vs.map((x, i) => ({
    n: i + 1, accion: x.accion, montos: { ...CERO, biDg: x.total, total: x.total }, tipoCambio: x.tc, monedaMontos: x.marca, fecha: "2026-10-05",
  })) as VersionHistorialCompra[];
  const ultima = versiones.at(-1)!;
  const compra = {
    origen, moneda: "USD", periodo: "202610", tipoDoc: "01", fecha: "2026-10-05",
    montos: ultima.montos, tipoCambio: ultima.tipoCambio, monedaMontos: ultima.monedaMontos,
  } as DetalleCompraLeido["compra"];
  return { compra, versiones };
}
const T = (n: number) => `${n}.00`;

describe("totalDeReferencia", () => {
  it.each<[string, "sire" | "agregada", V[], string | null]>([
    ["SIRE con TC y sin marca: la versión 1 está en soles", "sire", [v("original", T(370), "3.700", null)], T(370)],
    ["SIRE con los soles editados", "sire", [v("original", T(370), "3.700", null), v("editar", T(375), "3.700", "PEN")], T(370)],
    [
      "agregada antigua: cuenta la conversión, no la versión en dólares",
      "agregada",
      [v("agregada", T(100), "3.700", null), v("convertir_soles", T(370), "3.700", "PEN")],
      T(370),
    ],
    [
      "agregada antigua reconvertida tras deshacer y editar los dólares",
      "agregada",
      [
        v("agregada", T(100), "3.700", null), v("convertir_soles", T(370), "3.700", "PEN"), v("deshacer", T(100), "3.700", null),
        v("editar", T(200), "3.700", null), v("convertir_soles", T(740), "3.700", "PEN"),
      ],
      T(740),
    ],
    ["agregada por confirmar: ninguna está en soles", "agregada", [v("agregada", T(100), "3.700", null)], null],
    ["SIRE sin TC", "sire", [v("original", T(100), null, null)], null],
    ["SIRE sin TC, ya convertida", "sire", [v("original", T(100), null, null), v("corregir", T(375), "3.750", "PEN")], T(375)],
    [
      "corregir solo la fecha no fija los soles editados",
      "sire",
      [v("original", T(370), "3.700", null), v("editar", T(375), "3.700", "PEN"), v("corregir", T(375), "3.700", "PEN")],
      T(370),
    ],
    [
      "deshacer una corrección devuelve los soles editados, que siguen siéndolo",
      "sire",
      [
        v("original", T(370), "3.700", null), v("editar", T(375), "3.700", "PEN"), v("corregir", T(380), "3.750", "PEN"),
        v("deshacer", T(375), "3.700", "PEN"),
      ],
      T(370),
    ],
    [
      "de vuelta al TC del SIRE con un céntimo de diferencia: lo escribió la corrección",
      "sire",
      [v("original", "100.00", "3.700", null), v("corregir", "101.36", "3.750", "PEN"), v("corregir", "100.01", "3.700", "PEN")],
      "100.01",
    ],
    [
      "y si después se edita a mano, ya no coincide",
      "sire",
      [
        v("original", "100.00", "3.700", null), v("corregir", "101.36", "3.750", "PEN"), v("corregir", "100.01", "3.700", "PEN"),
        v("editar", "120.00", "3.700", "PEN"),
      ],
      "100.00",
    ],
  ])("%s", (_n, origen, vs, esperado) => {
    expect(totalDeReferencia(fila(origen, vs))).toBe(esperado);
  });
});

describe("partidaDeSoles: solo si desde ella los montos cambiaron únicamente por `corregir`", () => {
  const V1 = v("original", "100.00", "3.700", null);
  const A3750 = v("corregir", "101.36", "3.750", "PEN");
  const con = (accion: string, x: V): V => ({ ...x, accion, marca: "PEN" });
  it.each<[string, "sire" | "agregada", V[], [string, string] | null]>([
    ["SIRE recién llegada", "sire", [V1], ["3.700", "100.00"]],
    ["dos correcciones", "sire", [V1, A3750, v("corregir", "102.71", "3.800", "PEN")], ["3.700", "100.00"]],
    ["excluir y restaurar no cambian montos", "sire", [V1, A3750, con("excluir", A3750), con("restaurar", A3750)], ["3.700", "100.00"]],
    ["editar solo datos para SUNAT", "sire", [V1, con("editar", V1), A3750], ["3.700", "100.00"]],
    ["editar montos", "sire", [V1, A3750, v("editar", "120.00", "3.750", "PEN")], null],
    ["editar y dejarlos como estaban", "sire", [V1, v("editar", "120.00", "3.700", "PEN"), con("editar", V1)], null],
    ["editar y después corregir", "sire", [V1, v("editar", "120.00", "3.700", "PEN"), v("corregir", "121.65", "3.750", "PEN")], null],
    ["deshacer una edición devuelve la fila sin editar", "sire", [V1, A3750, v("editar", "120.00", "3.750", "PEN"), con("deshacer", A3750)], ["3.700", "100.00"]],
    ["rehacerla, la editada", "sire", [V1, v("editar", "120.00", "3.700", "PEN"), { ...V1, accion: "deshacer" }, v("rehacer", "120.00", "3.700", "PEN")], null],
    ["deshacer una corrección", "sire", [V1, A3750, { ...V1, accion: "deshacer" }], ["3.700", "100.00"]],
    ["agregada en soles", "agregada", [v("agregada", "100.00", "3.700", "PEN"), A3750], ["3.700", "100.00"]],
    ["agregada antigua: su conversión", "agregada", [v("agregada", "27.03", "3.700", null), v("convertir_soles", "100.01", "3.700", "PEN"), A3750], ["3.700", "100.01"]],
    ["agregada en dólares", "agregada", [v("agregada", "27.03", "3.700", null)], null],
    ["SIRE sin TC", "sire", [v("original", "100.00", null, null)], null],
    ["SIRE sin TC cuyos soles se dieron por buenos", "sire", [v("original", "100.00", null, null), v("corregir", "100.00", "3.750", "PEN"), v("corregir", "101.35", "3.800", "PEN")], ["3.750", "100.00"]],
  ])("%s", (_n, origen, vs, esperado) => {
    const p = partidaDeSoles(fila(origen, vs));
    expect(p === null ? null : [p.tipoCambio, p.montos.total]).toEqual(esperado);
  });

  it("mover un monto de casillero sin cambiar el total también cuenta", () => {
    const f = fila("sire", [V1, A3750, con("clasificar", A3750)]);
    const movida = { ...CERO, biDng: "101.36", total: "101.36" };
    f.versiones[2]!.montos = movida;
    expect(partidaDeSoles({ ...f, compra: { ...f.compra, montos: movida } })).toBeNull();
  });
});

describe("borde del céntimo: cambiar el TC las veces que sea no simula una edición a mano", () => {
  // Generador fijo: montos en soles de 1 céntimo a 10 millones que no salen de multiplicar dólares, y TC de 1.000 a 9.999.
  let semilla = 58;
  const azar = (n: number): number => (semilla = (semilla * 48271) % 2147483647) % n;
  const monto = (): string => (Number(azar([500, 100_000, 1_000_000_000][azar(3)]!)) / 100 + 0.01).toFixed(2);
  const tc = (): string => ((1000 + azar(azar(2) === 0 ? 3200 : 9000)) / 1000).toFixed(3);

  const corregir = (f: Fila, tipoCambio: string, soles?: EleccionSoles): ResultadoCorreccion =>
    corregirCompra({ ...f.compra, estadoMontos: "en_soles", totalReferencia: totalDeReferencia(f) }, { tipoCambio, soles });
  function con(f: Fila, accion: string, montos: DetalleCompraLeido["compra"]["montos"], tipoCambio: string | null): Fila {
    const compra = { ...f.compra, montos, tipoCambio, monedaMontos: "PEN" as const };
    return { compra, versiones: [...f.versiones, { accion, montos, tipoCambio, monedaMontos: "PEN" } as VersionHistorialCompra] };
  }

  it("300 filas, 6 cambios de TC con vuelta al original; una edición a mano al final siempre obliga a elegir", () => {
    let distintas = 0;
    let probadas = 0;
    for (let i = 0; i < 300; i++) {
      const t0 = tc();
      const inicial = fila("sire", [v("original", monto(), t0, null)]);
      let f = inicial;
      for (const t of [tc(), t0, tc(), tc(), t0, tc()]) {
        if (t === f.compra.tipoCambio) continue;
        const r = corregir(f, t);
        expect(r, `${inicial.compra.montos.total} a ${t0}: ${f.compra.tipoCambio} → ${t}`).toMatchObject({ ok: true });
        if (!r.ok) return;
        f = con(f, "corregir", montosACadenas(r.montos), r.tipoCambio);
        if (t === t0 && f.compra.montos.total !== inicial.compra.montos.total) distintas++;
        probadas++;
      }
      const total = (Number(f.compra.montos.total) + 1000).toFixed(2);
      const editada = con(f, "editar", { ...CERO, biDg: total, total }, f.compra.tipoCambio);
      expect(corregir(editada, f.compra.tipoCambio === "5.000" ? "5.001" : "5.000")).toMatchObject({ motivo: "soles_editados" });
    }
    expect(probadas).toBeGreaterThan(1500);
    // Sin esto, la prueba no ejercitaría el borde.
    expect(distintas).toBeGreaterThan(100);
  });
});
