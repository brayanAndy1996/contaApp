// Spec 072 · corte 2 · A4 (adversario): compras del SIRE en dólares, con los montos en soles y su XML en dólares convertido con el TC de la
// fila (R-4, R-5, R-11, CA-16). Cifras inventadas; RUC de los fixtures.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { detalleSanJuan } from "../../tests/ayudas/ubl";
import { Money, aceptarSugerenciaGuardada, crearEvaluarCompras, detallarHallazgo } from "../index";
import type { CompraEvaluable, HallazgoGuardado, HallazgoJson, ResultadoAceptar } from "../index";
import type { DetalleXml } from "../ubl/index";

const RUC = "20700000011";
const PROVEEDOR = [{ tipo: "6", numero: RUC }];
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
type Montos = Partial<typeof CERO>;
type Totales = Partial<DetalleXml["totales"]>;
const XML_CERO = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00" };

const suma = (v: readonly string[]): string => Money.suma(v.map((x) => Money.desde(x, "PEN")), "PEN").toString();
/** Σ de las 10 columnas, sin el total. */
const columnas = (m: Montos): string => suma(Object.entries(m).filter(([k]) => k !== "total").map(([, v]) => v));
const conTotal = (m: Montos): Montos => ({ total: columnas(m), ...m });

const enUsd = (t: Totales, o: Partial<DetalleXml> = {}): DetalleXml => detalleSanJuan({ moneda: "USD", totales: { ...XML_CERO, ...t }, ...o });
/** Compra del SIRE en dólares, TC 3.750, con los montos en soles y el total = Σ salvo que se dé otro. */
const compra = (montos: Montos, detalle: DetalleXml | null, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: "6", docNumero: RUC, tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
  moneda: "USD", tipoCambio: "3.750", origen: "sire", monedaMontos: null, clasificada: false,
  montos: { ...CERO, ...conTotal(montos) },
  xml: detalle === null ? null : { origen: "real", detalle },
  ...o,
});
const evaluar = (c: CompraEvaluable, marcado = false): HallazgoJson[] =>
  crearEvaluarCompras(PROVEEDOR, { xmlSimuladoEnReglas: false, proveedoresIsc: marcado ? PROVEEDOR : [] })(c);
const regla = (c: CompraEvaluable, r: string): HallazgoJson | undefined => evaluar(c).find((h) => h.regla === r);
const aceptar = (c: CompraEvaluable, h: HallazgoGuardado, o: { marcado?: boolean; enMasa?: boolean; gravado?: string } = {}): ResultadoAceptar =>
  aceptarSugerenciaGuardada({
    // Ida y vuelta por jsonb, como lo guarda `compra_hallazgo`.
    compra: c, hallazgo: JSON.parse(JSON.stringify(h)) as HallazgoGuardado, proveedoresConocidos: PROVEEDOR,
    proveedoresIsc: o.marcado === true ? PROVEEDOR : [], confirmar: true,
    dato: o.gravado === undefined ? undefined : { gravado: o.gravado }, enMasa: o.enMasa ?? false,
  });
/** Los montos tras aceptar; falla si se rechaza. */
function montosTras(c: CompraEvaluable, h: HallazgoGuardado | undefined, o: Parameters<typeof aceptar>[2] = {}): Montos {
  const r = aceptar(c, h!, o);
  if (!r.ok) throw new Error(`rechazada: ${r.rechazo}`);
  return r.montos;
}
const REVISAR = { ok: false, rechazo: "revisar_de_nuevo" };

const SIN_IGV = { biDg: "1000.00" };
/** ISC US$ 50.00 → 187.50. */
const XML_ISC = enUsd({ gravado: "216.67", isc: "50.00", total: "266.67" });

describe("A4 · medio céntimo", () => {
  // US$ 0.50 × 3.750 = 1.875: la fila trae 1.87 en «otros tributos» y el XML convertido, 1.88. Un céntimo es redondeo (R-11).
  const XML = enUsd({ gravado: "100.00", igv: "18.00", noGravado: "40.00", icbper: "0.50", total: "158.50" });

  it("control: con 1.88 en otros tributos, el ICBPER sale de ahí", () => {
    const c = compra({ biDg: "375.00", igvDg: "67.50", noGravado: "150.00", otrosTributos: "1.88" }, XML);
    expect(montosTras(c, regla(c, "R-ICB"))).toMatchObject({ noGravado: "150.00", otrosTributos: "0.00", icbper: "1.88" });
  });

  it.each([
    ["no gravado", { biDg: "375.00", igvDg: "67.50", noGravado: "150.00", otrosTributos: "1.87" }],
    ["la base", { biDg: "525.00", igvDg: "67.50", otrosTributos: "1.87" }],
  ])("H-A4-1: con 1.87 en otros tributos no se saca el ICBPER de %s (quedaría dos veces: 1.87 y 1.88)", (_n, montos) => {
    const c = compra(montos, XML);
    const h = regla(c, "R-ICB");
    const origen = (h?.sugerencia as { origen?: string } | null | undefined)?.origen;
    // Vale sacarlo de otros tributos o solo avisar; de otra columna, el ICBPER se declara dos veces y falta en el no gravado.
    expect([undefined, "otrosTributos"]).toContain(origen);
  });

  it("H-A4-2: San Juan en dólares (toda la base es ISC) con un céntimo menos en la fila sigue sugiriendo mover la base", () => {
    // US$ 770.00 → 2887.50. Sin XML se sugiere mover los 2887.49; con el XML que lo confirma no puede quedar sin sugerencia.
    const xml = enUsd({ isc: "770.00", total: "770.00" });
    const entera = compra({ biDg: "2887.50" }, xml);
    expect(montosTras(entera, regla(entera, "R-ISC"))).toMatchObject({ biDg: "0.00", isc: "2887.50", total: "2887.50" });
    const c = compra({ biDg: "2887.49" }, xml);
    expect(regla(compra({ biDg: "2887.49" }, null), "R-ISC")).toMatchObject({ sugerencia: { monto: "2887.49" } });
    expect(regla(c, "R-ISC")).toMatchObject({ sugerencia: { tipo: "mover", origen: "biDg", destino: "isc" }, requiereConfirmacion: true });
  });

  it.each([["80.54", "46.90"], ["80.55", "46.91"], ["80.56", "46.92"]])(
    "mixta 21.48/1.61 en dólares con base %s: el gravado es el del XML (33.64) y el resto, no gravado",
    (biDg, noGravado) => {
      const c = compra({ biDg, igvDg: "6.04" }, enUsd({ gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" }));
      const m = montosTras(c, regla(c, "R-MIX"));
      expect(m).toMatchObject({ biDg: "33.64", igvDg: "6.04", noGravado, total: c.montos.total });
      expect(columnas(m)).toBe(m.total);
    },
  );
});

describe("A4 · lo guardado en jsonb no aplica dólares como soles", () => {
  const c = compra(SIN_IGV, XML_ISC);
  const h = regla(c, "R-ISC")!;
  const s = h.sugerencia as { conversion: object };
  const con = (sugerencia: object, o: Partial<HallazgoGuardado> = {}): HallazgoGuardado => ({ ...h, sugerencia: { ...s, ...sugerencia }, ...o });

  it.each<[string, HallazgoGuardado]>([
    ["el monto en dólares", con({ monto: "50.00" })],
    ["el monto en dólares y sin conversión", con({ monto: "50.00", conversion: undefined })],
    ["sin conversión", con({ conversion: undefined })],
    ["conversión vacía", con({ conversion: {} })],
    ["conversión en lista", con({ conversion: ["isc", "50.00", "3.750"] })],
    ["los soles como dólares", con({ conversion: { ...s.conversion, dolares: "187.50" } })],
    ["TC 1.000 y monto en dólares", con({ monto: "50.00", conversion: { ...s.conversion, tipoCambio: "1.000" } })],
    ["otra cifra", con({ conversion: { ...s.conversion, cifra: "gravado" } })],
    ["TC ilegible", con({ conversion: { ...s.conversion, tipoCambio: "abc" } })],
    ["sin pedir confirmación", con({}, { requiereConfirmacion: false })],
    ["en dólares y sin pedir confirmación", con({ monto: "50.00", conversion: undefined }, { requiereConfirmacion: false })],
  ])("%s: ni suelta ni en lote", (_n, roto) => {
    expect(aceptar(c, roto)).toEqual(REVISAR);
    expect(aceptar(c, roto, { enMasa: true }).ok).toBe(false);
    expect(() => detallarHallazgo(roto, { tipo: "01", emision: "2026-10-02" })).not.toThrow();
  });

  it.each<[string, CompraEvaluable]>([
    ["otro TC (058b)", { ...c, tipoCambio: "3.751" }],
    ["sin TC", { ...c, tipoCambio: null }],
    ["otros dólares en el XML", compra(SIN_IGV, enUsd({ gravado: "216.67", isc: "50.01", total: "266.68" }))],
    ["XML nuevo en soles", compra(SIN_IGV, { ...XML_ISC, moneda: "PEN" })],
    ["XML nuevo con monedas mezcladas", compra(SIN_IGV, { ...XML_ISC, monedaUnica: false })],
    ["XML simulado", { ...c, xml: { origen: "simulado", detalle: XML_ISC } }],
    ["otros montos", compra({ biDg: "1000.01" }, XML_ISC)],
    ["la base en otro destino", compra({ biDng: "1000.00" }, XML_ISC)],
    ["el ISC ya movido", compra({ biDg: "812.50", isc: "187.50" }, XML_ISC)],
  ])("cambia entre evaluar y aceptar: %s", (_n, ahora) => {
    expect(aceptar(ahora, h)).toEqual(REVISAR);
  });

  it("agregada «por confirmar» que pasa a soles sin cambiar de cifras: lo respaldado en dólares no se aplica", () => {
    const antes = compra({ biDg: "266.67" }, XML_ISC, { origen: "agregada" });
    const enDolares = regla(antes, "R-ISC")!;
    expect(enDolares).toMatchObject({ sugerencia: { monto: "50.00" }, requiereConfirmacion: false });
    for (const enMasa of [false, true]) expect(aceptar({ ...antes, monedaMontos: "PEN" }, enDolares, { enMasa })).toEqual(REVISAR);
  });
});

describe("A4 · fila por revisar y XML raro", () => {
  it("una fila que ya movió los 50.00 en dólares solo completa lo que falta (137.50)", () => {
    const c = compra({ biDg: "950.00", isc: "50.00" }, XML_ISC);
    expect(montosTras(c, regla(c, "R-ISC"))).toMatchObject({ biDg: "812.50", isc: "187.50", total: "1000.00" });
  });

  it("XML simulado: con la bandera apagada, los mismos hallazgos que sin XML", () => {
    const c = compra(SIN_IGV, XML_ISC);
    expect(evaluar({ ...c, xml: { origen: "simulado", detalle: XML_ISC } })).toEqual(evaluar({ ...c, xml: null }));
  });

  it("«zapatilla» con XML en dólares: R-GP no cambia al convertir y no aparece otra regla", () => {
    const items = [{ ...detalleSanJuan().items[0]!, descripcion: "ZAPATILLA URBANA (PRUEBA)" }];
    const xml = enUsd({ gravado: "100.00", igv: "18.00", total: "118.00" }, { items });
    const montos = { biDg: "375.00", igvDg: "67.50" };
    const enSoles = compra(montos, { ...xml, moneda: "PEN", totales: { ...XML_CERO, gravado: "375.00", igv: "67.50", total: "442.50" } }, { moneda: "PEN", tipoCambio: null });
    expect(evaluar(compra(montos, xml))).toEqual(evaluar(enSoles));
    expect(evaluar(enSoles).map((h) => h.regla)).toEqual(["R-GP"]);
  });
});

describe("A4 · propiedades", () => {
  const cent = (n: number): string => {
    const a = Math.abs(n);
    return `${n < 0 ? "-" : ""}${Math.trunc(a / 100)}.${String(a % 100).padStart(2, "0")}`;
  };
  const chico = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 9_000 }));
  const tcs = fc.constantFrom("0.001", "0.999", "1.000", "3.333", "3.750", "3.751", "9999.999");

  it("fila armada con el XML × TC, con céntimos de más o de menos: lo guardado se acepta, nada se descuadra y nada entra en lote", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(
        fc.record({ g: fc.integer({ min: 0, max: 100_000 }), ng: chico, isc: chico, icb: fc.constantFrom(0, 1, 50, 150), otros: chico }),
        tcs, fc.boolean(), fc.boolean(), fc.boolean(),
        fc.array(fc.constantFrom(-1, 0, 1), { minLength: 4, maxLength: 4 }),
        fc.constantFrom("biDg", "noGravado", "otrosTributos", "icbper"),
        (x, tc, nota, marcado, dosDestinos, ruido, dondeIcb) => {
          const igv = Math.round(x.g * 0.18);
          const signo = nota ? -1 : 1;
          const v = (n: number) => cent(signo * n);
          const xml = enUsd(
            { gravado: v(x.g), igv: v(igv), noGravado: v(x.ng), isc: v(x.isc), icbper: v(x.icb), otros: v(x.otros), total: v(x.g + igv + x.ng + x.isc + x.icb + x.otros) },
            { identidad: { ...XML_ISC.identidad, tipo: nota ? "07" : "01" } },
          );
          const soles = (n: number) => Math.round((n * Number(tc.replace(".", ""))) / 1000);
          // El ISC y el ICBPER del XML, dentro de otra columna de la fila, como los entrega el SIRE.
          const m = { biDg: soles(x.g) + soles(x.isc) + ruido[0]!, igvDg: Math.max(0, soles(igv) + ruido[1]!), biDng: 0, noGravado: soles(x.ng) + Math.max(0, ruido[2]!), icbper: 0, otrosTributos: soles(x.otros) };
          m[dondeIcb] += soles(x.icb) + (x.icb > 1 ? ruido[3]! : 0);
          if (dosDestinos) {
            m.biDng = Math.trunc(m.biDg / 3);
            m.biDg -= m.biDng;
          }
          const c = compra(Object.fromEntries(Object.entries(m).map(([k, n]) => [k, v(Math.max(0, n))])), xml, { tipoCambio: tc, tipoDoc: nota ? "07" : "01" });
          for (const h of evaluar(c, marcado)) {
            if (h.sugerencia === null) continue;
            expect(h.requiereConfirmacion).toBe(true);
            const s = h.sugerencia as { tipo: string; exacto?: string | null; estimado?: string };
            const r = montosTras(c, h, { marcado, ...(s.tipo === "separar" && s.exacto === null ? { gravado: s.estimado! } : {}) });
            expect(columnas(r)).toBe(r.total);
            expect(r.total).toBe(c.montos.total);
            expect(aceptar(c, h, { marcado, enMasa: true })).toEqual({ ok: false, rechazo: "no_masiva" });
            aceptadas += 1;
          }
        },
      ),
      { numRuns: 1_500, seed: 72 },
    );
    expect(aceptadas).toBeGreaterThan(300);
  });
});

describe("A4 · las compras en soles no cambian (resultado de origin/main ef8a79d2)", () => {
  const PEN = { moneda: "PEN", tipoCambio: null } as const;
  const enPen = (t: Totales): DetalleXml => enUsd(t, { moneda: "PEN" });
  const ceros = { biDgng: "0.00", biDng: "0.00" };

  it.each<[string, Montos, DetalleXml, HallazgoJson[]]>([
    ["ISC: exacto, sin confirmación y un céntimo sí se mueve", { biDg: "1000.00", isc: "187.49" }, enPen({ gravado: "812.50", isc: "187.50", total: "1000.00" }), [
      { regla: "R-ISC", sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto: "0.01" }, lecturas: { biDg: "1000.00", igvDg: "0.00", isc: "187.49", ...ceros }, requiereConfirmacion: false },
    ]],
    ["ICBPER desde no gravado", { biDg: "375.00", igvDg: "67.50", noGravado: "4.99" }, enPen({ gravado: "375.00", igv: "67.50", noGravado: "3.11", icbper: "1.88", total: "447.49" }), [
      { regla: "R-ICB", sugerencia: { tipo: "mover", origen: "noGravado", destino: "icbper", monto: "1.88" }, lecturas: { noGravado: "4.99", icbper: "0.00" }, requiereConfirmacion: false },
    ]],
    ["mixta 21.48/1.61", { biDg: "21.48", igvDg: "1.61" }, enPen({ gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" }), [
      { regla: "R-MIX", sugerencia: { tipo: "separar", columnaBi: "biDg", min: "8.92", max: "8.97", estimado: "8.94", exacto: "8.97" }, lecturas: { biDg: "21.48", igvDg: "1.61", ...ceros }, requiereConfirmacion: false },
    ]],
  ])("%s", (_n, montos, xml, esperado) => {
    const c = compra(montos, xml, PEN);
    expect(evaluar(c)).toEqual(esperado);
    expect(aceptar(c, esperado[0]!, { enMasa: true }).ok).toBe(true);
  });
});
