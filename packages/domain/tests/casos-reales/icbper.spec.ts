// Caso real ICBPER (spec 033 · T2, rojo; CA-1, CA-2): F001-3064, 3 bolsas a 0.50 = ICBPER 1.50 (fixture sintético de 009).
// Variantes sintéticas del SIRE: el ICBPER cae en otros tributos, en no gravado o dentro de la BI DG 101.50. Descarga → aceptar
// → la siguiente evaluación no la repite. Solo API pública de compras y ubl.
import { describe, expect, it } from "vitest";
import { aceptarSugerenciaGuardada, crearEvaluarCompras } from "../../src/compras/index";
import type { CompraEvaluable, EntradaAceptar, HallazgoJson } from "../../src/compras/index";
import { leerUbl } from "../../src/ubl/index";
import { FIXTURES, utf8 } from "../ayudas/ubl";

const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };
const PROVEEDOR = { tipo: "6", numero: "20700000053" } as const;
const detalle = leerUbl(utf8(FIXTURES.icbper));

const compra = (montos: Partial<typeof CERO>, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: PROVEEDOR.tipo,
  docNumero: PROVEEDOR.numero,
  tipoDoc: "01",
  serie: "F001",
  numero: "3064",
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null, origen: "sire", monedaMontos: null,
  clasificada: false,
  montos: { ...CERO, ...montos },
  xml: { origen: "subido", detalle },
  ...o,
});
const evaluar = (c: CompraEvaluable): HallazgoJson[] => crearEvaluarCompras([PROVEEDOR], { xmlSimuladoEnReglas: false })(c);
const rIcb = (c: CompraEvaluable): HallazgoJson | undefined => evaluar(c).find((h) => h.regla === "R-ICB");
const entrada = (c: CompraEvaluable, h: HallazgoJson | undefined, o: Partial<EntradaAceptar> = {}): EntradaAceptar => ({
  compra: c,
  hallazgo: h,
  proveedoresConocidos: [PROVEEDOR],
  confirmar: true,
  dato: undefined,
  enMasa: false,
  ...o,
});

const EN_OTROS = compra({ biDg: "100.00", igvDg: "18.00", otrosTributos: "1.50", total: "119.50" });
const EN_NO_GRAVADO = compra({ biDg: "100.00", igvDg: "18.00", noGravado: "1.50", total: "119.50" });
const EN_BI = compra({ biDg: "101.50", igvDg: "18.00", total: "119.50" });

describe("caso real ICBPER sintético · F001-3064 (CA-1)", () => {
  it.each([
    ["otros tributos", EN_OTROS, "otrosTributos"],
    ["no gravado", EN_NO_GRAVADO, "noGravado"],
    ["la BI DG 101.50", EN_BI, "biDg"],
  ] as const)("ICBPER 1.50 en %s: R-ICB mover 1.50 a icbper, respaldada por el XML (sin confirmación)", (_n, c, origen) => {
    const h = rIcb(c);
    expect(h).toBeDefined();
    expect(h!.sugerencia).toEqual({ tipo: "mover", origen, destino: "icbper", monto: "1.50" });
    expect(h!.requiereConfirmacion).toBe(false);
    expect(h!.lecturas.icbper).toBe("0.00");
    expect(h!.lecturas[origen]).toBe(c.montos[origen]);
  });

  it("descarga → aceptar (individual y en masa): icbper 1.50, el origen baja 1.50 y el total no cambia", () => {
    for (const [c, origen, resto] of [
      [EN_OTROS, "otrosTributos", "0.00"],
      [EN_NO_GRAVADO, "noGravado", "0.00"],
      [EN_BI, "biDg", "100.00"],
    ] as const) {
      const h = rIcb(c);
      for (const enMasa of [false, true]) {
        const r = aceptarSugerenciaGuardada(entrada(c, h, { enMasa }));
        expect(r).toMatchObject({ ok: true, excluir: false, clasifica: false });
        if (!r.ok) throw new Error("se esperaba ok");
        expect(r.montos.icbper).toBe("1.50");
        expect(r.montos[origen]).toBe(resto);
        expect(r.montos.total).toBe("119.50");
      }
    }
  });

  it("aceptada no reaparece: la fila ya con ICBPER 1.50 no da R-ICB", () => {
    const aceptada = compra({ biDg: "100.00", igvDg: "18.00", icbper: "1.50", total: "119.50" });
    expect(rIcb(aceptada)).toBeUndefined();
    expect(evaluar(aceptada).filter((h) => h.regla === "R-ICB")).toEqual([]);
  });

  it("la fila cambió desde que se evaluó (el origen ya no tiene 1.50): aceptar es «revisar de nuevo»", () => {
    const h = rIcb(EN_OTROS);
    const cambiada = compra({ biDg: "100.00", igvDg: "18.00", otrosTributos: "0.50", total: "118.50" });
    expect(aceptarSugerenciaGuardada(entrada(cambiada, h))).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });

  it("R-ICB apagada por el estudio: ni se evalúa ni se acepta lo guardado (revisar de nuevo)", () => {
    const apagadas = ["R-ICB"] as const;
    const h = rIcb(EN_OTROS);
    expect(h).toBeDefined();
    const sin = crearEvaluarCompras([PROVEEDOR], { xmlSimuladoEnReglas: false, reglasApagadas: [...apagadas] })(EN_OTROS);
    expect(sin.find((x) => x.regla === "R-ICB")).toBeUndefined();
    expect(aceptarSugerenciaGuardada(entrada(EN_OTROS, h, { reglasApagadas: [...apagadas] }))).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });

  it("XML simulado no entra en las reglas por defecto: sin R-ICB; con la bandera sí", () => {
    const simulada = { ...EN_OTROS, xml: { origen: "simulado" as const, detalle } };
    expect(rIcb(simulada)).toBeUndefined();
    const con = crearEvaluarCompras([PROVEEDOR], { xmlSimuladoEnReglas: true })(simulada);
    expect(con.find((x) => x.regla === "R-ICB")).toBeDefined();
  });

  it("sin XML y sin marca (el comprobante original): ninguna R-ICB", () => {
    const sinXml: CompraEvaluable = compra(EN_OTROS.montos, { xml: null });
    expect(rIcb(sinXml)).toBeUndefined();
  });

  it("el ICBPER del XML no cabe en el origen (otros 1.00): hallazgo sin sugerencia y aceptar es «revisar de nuevo»", () => {
    const c = compra({ biDg: "100.00", igvDg: "18.00", otrosTributos: "1.00", total: "119.00" });
    const h = rIcb(c);
    expect(h).toBeDefined();
    expect(h!.sugerencia).toBeNull();
    expect(aceptarSugerenciaGuardada(entrada(c, h))).toEqual({ ok: false, rechazo: "revisar_de_nuevo" });
  });
});
