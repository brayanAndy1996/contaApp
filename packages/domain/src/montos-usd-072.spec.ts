// Spec 072 · T1 (rojo). Criterios de aceptación en el dominio (CA-1 a CA-6 y CA-8) y casos reales. Regla: todo monto
// guardado está en soles; `moneda` y TC describen el documento. Contratos (plan 072): `FilaReemplazo.moneda`,
// `FilaEvaluable.documento`, `CompraEvaluable`/`CompraLeidaPlana` con `origen` y `monedaMontos`, `aplicarEdicion` con
// `documento` de 4.º argumento y el error `MONTOS_POR_CONFIRMAR`. Cifras inventadas; RUC sintéticos.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEMILLA, centavosAString } from "../tests/ayudas/comprobante";
import { montosDe } from "../tests/ayudas/filas";
import { ctx, fila, xml } from "../tests/ayudas/filas-motor";
import { CABECERA, filaReemplazo, lineasCrlf } from "../tests/ayudas/filas-reemplazo";
import { compraLeida } from "../tests/ayudas/filas-venta";
import { detalleSanJuan } from "../tests/ayudas/ubl";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import {
  EntradaPrevalidacionInvalidaError,
  EntradaReglasInvalidaError,
  Money,
  aceptarSugerenciaGuardada,
  altaEnSoles,
  aplicarEdicion,
  canonHuella,
  compraLeidaAFila,
  crearEvaluarCompras,
  evaluarReglas,
  generarTxt,
  igvEsperado,
  prepararArchivo,
  prevalidar,
  resumirCambios,
  resumirCompras,
} from "./index";
import { TASA_IGV_10_5, TASA_IGV_15, TASA_IGV_18 } from "./dinero/igv";
import type { CompraEvaluable, CompraLeidaPlana, FilaEvaluable, FilaReemplazo, HallazgoJson } from "./index";
import type { DetalleXml } from "./ubl/index";

const OPC = { cabecera: CABECERA, registro: REGISTRO_PROVISIONAL };
const TXT = { permitirProvisional: true, registro: REGISTRO_PROVISIONAL };
const USD = { moneda: "USD", tipoCambio: "3.750" } as const;
const SOLES = { moneda: "PEN", tipoCambio: null } as const;
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};

/** Compra del SIRE de un documento USD (TC 3.750), montos ya en soles; sin marca (descargada antes de la 072). */
function compra(montos: Partial<typeof CERO>, o: Partial<CompraEvaluable> = {}): CompraEvaluable {
  return {
    docTipo: "6", docNumero: "20700000011", tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
    moneda: "USD", tipoCambio: "3.750", origen: "sire", monedaMontos: null, clasificada: false,
    montos: { ...CERO, ...montos },
    ...o,
  };
}

const evaluar = (c: CompraEvaluable): HallazgoJson[] => crearEvaluarCompras([{ tipo: c.docTipo, numero: c.docNumero }])(c);
const regla = (hs: HallazgoJson[], r: string) => hs.find((h) => h.regla === r);
const conXml = (c: CompraEvaluable, detalle: DetalleXml): CompraEvaluable => ({ ...c, xml: { origen: "real", detalle } });
const totales = (t: Partial<DetalleXml["totales"]>): DetalleXml["totales"] => ({
  gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00", ...t,
});

const leida = (o: Partial<CompraLeidaPlana>, bi: string, igv: string, total: string): CompraLeidaPlana => {
  const base = compraLeida();
  return { ...base, ...USD, montos: { ...base.montos, biDg: bi, igvDg: igv, total }, ...o };
};
const aResumen = (f: FilaReemplazo) =>
  resumirCompras(
    [{ id: f.id, origen: "sire", excluida: false, descartada: false, original: f.montos, vigente: f.montos }],
    new Map([[f.id, "3.750"]]),
  );
const cifras = (c: { biDg: Money; igvDg: Money; total: Money }) => [c.biDg.toString(), c.igvDg.toString(), c.total.toString()];
const lineas = (filas: FilaReemplazo[]) => lineasCrlf(generarTxt(filas, CABECERA, TXT).bytes);

describe("CA-1 · la fila del SIRE ya viene en soles (375.00 + 67.50 = 442.50, TC 3.750)", () => {
  const f = () => compraLeidaAFila(leida({}, "375.00", "67.50", "442.50")).fila;

  it("la fila lleva la moneda del documento (USD y 3.750) y los montos en soles", () => {
    expect([f().moneda, f().tipoCambio, f().montos.moneda, f().montos.total.toString()]).toEqual(["USD", "3.750", "PEN", "442.50"]);
  });

  it("el resumen suma 375.00, 67.50 y 442.50, sin convertir otra vez", () => {
    const r = aResumen(f());
    expect(cifras(r.casilleros.vigente)).toEqual(["375.00", "67.50", "442.50"]);
    expect(cifras(r.casilleros.original)).toEqual(["375.00", "67.50", "442.50"]);
  });

  it("excluirla da un impacto en IGV de −67.50", () => {
    const fila1 = f();
    const r = resumirCambios([fila1], [{ ...fila1, estado: "excluida" }]) as { impactoIgv: { total: Money } };
    expect(r.impactoIgv.total.toString()).toBe("-67.50");
  });

  it("su línea del archivo lleva los mismos montos, USD y 3.750, y es apta", () => {
    expect(lineas([f()])).toEqual([
      "202610|01|F001|123|05/10/2026|6|20701000260|PROVEEDOR DE PRUEBA SAC|USD|3.750|375.00|67.50|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|442.50",
    ]);
    expect(prevalidar([f()], OPC).errores).toEqual([]);
  });
});

describe("CA-2 · alta en dólares: US$ 100.03 + 18.01 a 3.750", () => {
  it("guarda y escribe 375.11, 67.54 y 442.65 con USD y 3.750; el previo la da por apta", () => {
    const j = altaEnSoles(montosDe("USD", { biDg: "100.03", igvDg: "18.01" }), USD).toJSON();
    const { fila: f } = compraLeidaAFila(
      { ...compraLeida(), ...USD, origen: "agregada", monedaMontos: "PEN", montos: { ...j.columnas, total: j.total } },
    );
    expect(lineas([f])).toEqual([
      "202610|01|F001|123|05/10/2026|6|20701000260|PROVEEDOR DE PRUEBA SAC|USD|3.750|375.11|67.54|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|442.65",
    ]);
    expect(prevalidar([f], OPC).errores).toEqual([]);
  });
});

describe("CA-3 · tolerancia del IGV en USD (±0.07 con 3.750; 375.11 × 18 % = 67.52)", () => {
  const sumaDe = (igv: string) => Money.desde("375.11", "PEN").sumar(Money.desde(igv, "PEN")).toString();
  const porRegla = (igv: string, doc: typeof USD | typeof SOLES) =>
    regla(evaluar(compra({ biDg: "375.11", igvDg: igv, total: sumaDe(igv) }, { ...doc })), "R-MIX") === undefined;
  const porEdicion = (igv: string, doc: typeof USD | typeof SOLES) =>
    aplicarEdicion(montosDe("PEN", {}), { biDg: "375.11", igvDg: igv }, { tipo: "01", emision: "2026-10-05" }, doc).cuadre.cuadra;
  const porPrevio = (igv: string, doc: typeof USD | typeof SOLES) =>
    !prevalidar([filaReemplazo({ biDg: "375.11", igvDg: igv }, { ...doc, montosEn: "PEN" })], OPC).errores.some((e) => e.codigo === "IGV");

  it.each([
    ["67.54", true],
    ["67.58", true],
    ["67.59", true],
    ["67.45", true],
    ["67.60", false],
    ["67.44", false],
  ])("documento USD, IGV %s: cuadra = %s en regla, edición y previo", (igv, ok) => {
    expect({ regla: porRegla(igv, USD), edicion: porEdicion(igv, USD), previo: porPrevio(igv, USD) }).toEqual({ regla: ok, edicion: ok, previo: ok });
  });

  it.each([
    ["67.53", true],
    ["67.54", false],
  ])("documento en soles sigue en ±0.01: IGV %s cuadra = %s", (igv, ok) => {
    expect({ regla: porRegla(igv, SOLES), edicion: porEdicion(igv, SOLES), previo: porPrevio(igv, SOLES) }).toEqual({ regla: ok, edicion: ok, previo: ok });
  });

  it("caso real mixta 21.48 / 1.61 en un documento USD: la tolerancia no la esconde (R-MIX y error IGV)", () => {
    const c = compra({ biDg: "21.48", igvDg: "1.61", total: "23.09" });
    expect(regla(evaluar(c), "R-MIX")).toBeDefined();
    const f = filaReemplazo({ biDg: "21.48", igvDg: "1.61" }, { ...USD, montosEn: "PEN" });
    expect(prevalidar([f], OPC).errores.map((e) => e.codigo)).toEqual(["IGV"]);
  });
});

describe("R-5 · lo que cuadra a ±0.01 en dólares cuadra convertido por componente", () => {
  it("propiedad: facturas y notas al 18 %, 10.5 % y 15 %, con el IGV exacto o a un céntimo de dólar y TC de 3 decimales", () => {
    fc.assert(
      fc.property(
        fc.constantFrom([TASA_IGV_18, "2026-10-02"] as const, [TASA_IGV_10_5, "2026-10-02"] as const, [TASA_IGV_15, "2027-03-02"] as const),
        fc.integer({ min: 100, max: 5_000_000 }),
        fc.constantFrom("-0.01", "0.00", "0.01"),
        fc.oneof(fc.integer({ min: 3000, max: 4500 }), fc.integer({ min: 1, max: 9_999_999 })),
        fc.boolean(),
        ([tasa, emision], base, delta, milesimas, nota) => {
          const bi = Money.desde(centavosAString(base), "USD");
          const igv = igvEsperado(bi, tasa).sumar(Money.desde(delta, "USD"));
          const conSigno = (m: Money): string => (nota ? m.negar() : m).toString();
          const d = { moneda: "USD", tipoCambio: `${Math.floor(milesimas / 1000)}.${String(milesimas % 1000).padStart(3, "0")}` } as const;
          const dolares = montosDe("USD", { biDg: conSigno(bi), igvDg: conSigno(igv) });
          const fechas = { tipo: "01", emision };
          expect(aplicarEdicion(dolares, {}, fechas, d).cuadre.cuadra, "en dólares").toBe(true);
          expect(aplicarEdicion(altaEnSoles(dolares, d), {}, fechas, d).cuadre.cuadra, "en soles").toBe(true);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
  });
});

describe("CA-4 · el XML en dólares no alimenta reglas sobre una fila en soles (R-4; corte 2: entra convertido, R-11)", () => {
  const SIN_IGV = { biDg: "1000.00", total: "1000.00" };
  const xmlIsc = detalleSanJuan({ moneda: "USD", totales: totales({ gravado: "216.67", isc: "50.00", total: "266.67" }) });

  // Corte 2 (R-11): ya no es «como sin XML»: el ISC entra convertido (187.50). Los demás casos, en `compras/xml-en-soles-072.spec.ts`.
  it.each([
    ["SIRE sin marca", { origen: "sire", monedaMontos: null }],
    ["SIRE con marca", { origen: "sire", monedaMontos: "PEN" }],
    ["agregada ya en soles", { origen: "agregada", monedaMontos: "PEN" }],
  ] as const)("%s: San Juan 1000.00 sin IGV y XML con ISC US$ 50.00 → nunca sugiere mover 50.00", (_n, o) => {
    const c = compra(SIN_IGV, o);
    const hs = evaluar(conXml(c, xmlIsc));
    expect(regla(hs, "R-ISC")).toMatchObject({ sugerencia: { tipo: "mover", monto: "187.50" }, requiereConfirmacion: true });
  });

  it("control: la agregada por confirmar (montos en dólares) sí se compara con su XML", () => {
    const c = compra({ biDg: "266.67", total: "266.67" }, { origen: "agregada" });
    expect(regla(evaluar(conXml(c, xmlIsc)), "R-ISC")).toMatchObject({ sugerencia: { monto: "50.00" }, requiereConfirmacion: false });
  });

  // Corte 2 (R-11): antes el ICBPER en dólares no contaba; ahora cuenta convertido (0.50 × 3.750 = 1.88).
  it("R-ICB: el ICBPER US$ 0.50 del XML nunca se mueve sin convertir en una fila en soles", () => {
    const c = compra({ biDg: "375.00", igvDg: "67.50", noGravado: "5.00", total: "447.50" });
    const d = detalleSanJuan({ moneda: "USD", totales: totales({ gravado: "100.00", igv: "18.00", noGravado: "0.83", icbper: "0.50", total: "119.33" }) });
    expect(regla(evaluar(conXml(c, d)), "R-ICB")).toMatchObject({ sugerencia: { monto: "1.88" }, requiereConfirmacion: true });
  });

  it("R-MIX: con otro IGV al convertir, el gravado del XML no da el exacto; aceptar usa la misma evaluación", () => {
    const c = conXml(
      compra({ biDg: "21.48", igvDg: "1.61", total: "23.09" }),
      detalleSanJuan({ moneda: "USD", totales: totales({ gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" }) }),
    );
    const h = regla(evaluar(c), "R-MIX")!;
    expect(h).toMatchObject({ sugerencia: { exacto: null }, requiereConfirmacion: true });
    const r = aceptarSugerenciaGuardada({
      compra: c, hallazgo: h, proveedoresConocidos: [{ tipo: "6", numero: "20700000011" }],
      confirmar: true, dato: { gravado: "8.97" }, enMasa: false,
    });
    expect(r).toMatchObject({ ok: true, montos: { biDg: "8.97", igvDg: "1.61", noGravado: "12.51", total: "23.09" } });
  });

  const GLOSA = "Par de zapatillas deportivas de prueba (PRUEBA)";

  it("caso real zapatilla: R-GP sigue leyendo la glosa del XML en dólares", () => {
    const c = compra({ biDg: "562.50", igvDg: "101.25", total: "663.75" });
    const d = detalleSanJuan({
      moneda: "USD",
      totales: totales({ gravado: "150.00", igv: "27.00", total: "177.00" }),
      items: [{ descripcion: GLOSA, cantidad: "1", unidad: "NIU", precioUnitario: "150.00", valor: "150.00", afectacion: "gravado", igv: "27.00", isc: "0.00", icbper: "0.00" }],
    });
    const hs = evaluar(conXml(c, d));
    expect(regla(hs, "R-GP")).toMatchObject({ sugerencia: { tipo: "excluir", palabra: "zapatilla" } });
    expect(hs.map((h) => h.regla)).toEqual(["R-GP"]);
  });

  it("glosas: XML en la moneda del documento sí; en una fila de documento en soles, un XML USD sigue sin contar", () => {
    const usdXml = xml({ moneda: "USD", gravado: Money.desde("100.00", "USD"), igv: Money.desde("18.00", "USD"), noGravado: Money.cero("USD"), isc: Money.cero("USD"), icbper: Money.cero("USD"), total: Money.desde("118.00", "USD"), glosas: [GLOSA] });
    const de = (documento: typeof USD | typeof SOLES) =>
      evaluarReglas([fila({ documento, xml: usdXml })], ctx()).hallazgos.map((h) => h.regla);
    expect(de(USD)).toEqual(["R-GP"]);
    expect(de(SOLES)).toEqual([]);
  });

  it("caso real San Juan en un documento USD, sin XML: R-ISC mueve los soles y el previo es apto", () => {
    const c = compra({ biDg: "2887.50", total: "2887.50" });
    expect(regla(evaluar(c), "R-ISC")).toMatchObject({ sugerencia: { tipo: "mover", monto: "2887.50" } });
    const f = filaReemplazo({ biDg: "2887.50", igvDg: "0.00" }, { ...USD, montosEn: "PEN" });
    expect(prevalidar([f], OPC).errores).toEqual([]);
  });
});

describe("CA-5 · agregada antigua de 100.00 + 18.00 en dólares (P-2)", () => {
  const fila1 = (o: Partial<CompraLeidaPlana>, bi: string, igv: string, total: string) =>
    compraLeidaAFila(leida({ origen: "agregada", monedaMontos: null, ...o }, bi, igv, total)).fila;
  const previo = (f: FilaReemplazo) =>
    prepararArchivo({ libro: "compras", ...OPC, original: [], vigente: [f], permitirProvisional: true });

  it("por confirmar: MONTOS_POR_CONFIRMAR en la fila y el archivo no se puede generar", () => {
    const f = fila1({}, "100.00", "18.00", "118.00");
    expect(f.montos.moneda).toBe("USD");
    const p = previo(f);
    expect(p.resultado.errores.map((e) => [e.filaId, e.codigo])).toEqual([["c1", "MONTOS_POR_CONFIRMAR"]]);
    expect(p).toMatchObject({ generable: false, motivo: "prevalidacion_fallida" });
  });

  it("«Convertir» (375.00 + 67.50) y «Ya están en soles» (100.00 + 18.00): aptas; los montos son los que se guardaron", () => {
    for (const [bi, igv, total] of [["375.00", "67.50", "442.50"], ["100.00", "18.00", "118.00"]] as const) {
      const f = fila1({ monedaMontos: "PEN" }, bi, igv, total);
      expect([f.montos.moneda, f.montos.total.toString()]).toEqual(["PEN", total]);
      expect(previo(f).resultado.errores).toEqual([]);
    }
  });

  it("mientras tanto el resumen la convierte, como hoy (375.00 + 67.50)", () => {
    expect(cifras(aResumen(fila1({}, "100.00", "18.00", "118.00")).casilleros.vigente)).toEqual(["375.00", "67.50", "442.50"]);
  });

  it("una fila del SIRE USD sin TC no es «por confirmar»: es USD_SIN_TC", () => {
    const f = compraLeidaAFila(leida({ tipoCambio: null }, "100.00", "18.00", "118.00")).fila;
    expect(f.montos.moneda).toBe("USD");
    expect(prevalidar([f], OPC).errores.map((e) => e.codigo)).toEqual(["USD_SIN_TC"]);
  });
});

describe("TC: lo decide la moneda del documento, no la de los montos", () => {
  const codigos = (moneda: "PEN" | "USD", tipoCambio: string | null) =>
    prevalidar([filaReemplazo(undefined, { moneda, montosEn: "PEN", tipoCambio })], OPC).errores.map((e) => e.codigo);

  it("documento USD con montos en soles: exige TC válido", () => {
    expect(codigos("USD", "3.750")).toEqual([]);
    expect(codigos("USD", null)).toEqual(["USD_SIN_TC"]);
    expect(codigos("USD", "abc")).toEqual(["TC_INVALIDO"]);
  });

  it("documento en soles: sin TC", () => {
    expect(codigos("PEN", "3.750")).toEqual(["TC_INVALIDO"]);
  });
});

describe("CA-6 · huella: solo cambia si la moneda del documento y la de los montos difieren", () => {
  const moneda = (f: FilaReemplazo): unknown => {
    const canon = canonHuella({ cabecera: CABECERA, formato: { id: "X", version: "1", oficial: false }, original: [], vigente: [f] });
    expect(canon.startsWith("h2\n")).toBe(true);
    return (JSON.parse(canon.slice(3)) as unknown[][][])[3]![0]![9];
  };

  it("documento y montos iguales: la moneda va como hasta ahora; distintos: [documento, montos]", () => {
    expect(moneda(filaReemplazo())).toBe("PEN");
    expect(moneda(filaReemplazo(undefined, { ...USD, estado: "agregada" }))).toBe("USD");
    expect(moneda(filaReemplazo(undefined, { ...USD, montosEn: "PEN" }))).toEqual(["USD", "PEN"]);
  });
});

describe("CA-8 (propiedad) · el TC de una fila del SIRE no altera ningún total", () => {
  it("cualquier TC: resumen e impacto son los montos guardados", () => {
    const milesimas = fc.integer({ min: 1, max: 9_999_999 }).map((n) => `${Math.trunc(n / 1000)}.${String(n % 1000).padStart(3, "0")}`);
    const centimos = fc.integer({ min: 0, max: 100_000_000 });
    fc.assert(
      fc.property(milesimas, centimos, centimos, fc.constantFrom("PEN" as const, null), (tipoCambio, bi, igv, monedaMontos) => {
        const [b, i, t] = [centavosAString(bi), centavosAString(igv), centavosAString(bi + igv)];
        const f = compraLeidaAFila(leida({ tipoCambio, monedaMontos }, b, i, t)).fila;
        const r = resumirCompras(
          [{ id: f.id, origen: "sire", excluida: false, descartada: false, original: f.montos, vigente: f.montos }],
          new Map([[f.id, tipoCambio]]),
        );
        const c = resumirCambios([f], [{ ...f, estado: "excluida" }]) as { impactoIgv: { total: Money } };
        expect(cifras(r.casilleros.vigente)).toEqual([b, i, t]);
        expect(c.impactoIgv.total.toString()).toBe(centavosAString(-igv));
      }),
      { seed: 20261223, numRuns: 200 },
    );
  });
});

describe("obligatorios a propósito: sin la moneda del documento no se evalúa (053 D-1)", () => {
  it("FilaReemplazo sin `moneda` o con una desconocida: entrada inválida", () => {
    const f: Record<string, unknown> = { ...filaReemplazo() };
    delete f["moneda"];
    expect(() => prevalidar([f as unknown as FilaReemplazo], OPC)).toThrow(EntradaPrevalidacionInvalidaError);
    expect(() => prevalidar([{ ...filaReemplazo(), moneda: "EUR" } as unknown as FilaReemplazo], OPC)).toThrow(
      EntradaPrevalidacionInvalidaError,
    );
  });

  it("FilaEvaluable sin `documento` o con una moneda desconocida: entrada inválida", () => {
    const f: Record<string, unknown> = { ...fila() };
    delete f["documento"];
    expect(() => evaluarReglas([f as unknown as FilaEvaluable], ctx())).toThrow(EntradaReglasInvalidaError);
    expect(() => evaluarReglas([fila({ documento: { moneda: "EUR", tipoCambio: null } as never })], ctx())).toThrow(
      EntradaReglasInvalidaError,
    );
  });
});
