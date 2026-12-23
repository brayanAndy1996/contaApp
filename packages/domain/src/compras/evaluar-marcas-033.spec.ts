// Spec 033 · T2 (rojo): las marcas del catálogo global (D-6) en la evaluación de compras: `crearEvaluarCompras` y la entrada de
// `aceptarSugerenciaGuardada` reciben `proveedoresIsc` y `proveedoresIcbper` opcionales. CA-2 (R-ICB), CA-3 (San Juan ISC con
// contextos iguales en descarga, aceptar y previo; sin marca, lo guardado es «revisar de nuevo»).
import { describe, expect, it } from "vitest";
import { detalleSanJuan } from "../../tests/ayudas/ubl";
import { aceptarSugerenciaGuardada } from "./aceptar";
import type { EntradaAceptar } from "./aceptar";
import { crearEvaluarCompras } from "./evaluar";
import type { CompraEvaluable, HallazgoJson, OpcionesEvaluar } from "./evaluar";
import type { DetalleXml } from "../ubl/index";

const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };
const REVISAR = { ok: false, rechazo: "revisar_de_nuevo" } as const;
const SIN_SIMULADO = { xmlSimuladoEnReglas: false } as const;

// San Juan (emisor de ISC) en una factura con IGV 18 % y el ISC dentro de la BI: BI DG 100.00, IGV 18.00; el XML indica ISC 20.00.
const SAN_JUAN = { tipo: "6", numero: "20700000011" } as const;
const OTRO = { tipo: "6", numero: "20100070970" } as const;
const detalleIsc = (): DetalleXml =>
  detalleSanJuan({ totales: { gravado: "80.00", igv: "18.00", noGravado: "0.00", isc: "20.00", icbper: "0.00", otros: "0.00", total: "118.00" } });
const SJ_SIN_XML: CompraEvaluable = {
  docTipo: "6",
  docNumero: "20700000011",
  tipoDoc: "01",
  serie: "F001",
  numero: "1040",
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null, origen: "sire", monedaMontos: null,
  clasificada: false,
  montos: { ...CERO, biDg: "100.00", igvDg: "18.00", total: "118.00" },
};
const SJ: CompraEvaluable = { ...SJ_SIN_XML, xml: { origen: "subido", detalle: detalleIsc() } };

const conocidos = (c: CompraEvaluable) => [{ tipo: c.docTipo, numero: c.docNumero }];
const evaluar = (c: CompraEvaluable, extra: Partial<OpcionesEvaluar> = {}): HallazgoJson[] =>
  crearEvaluarCompras(conocidos(c), { ...SIN_SIMULADO, ...extra })(c);
const de = (hs: HallazgoJson[], regla: string): HallazgoJson | undefined => hs.find((h) => h.regla === regla);
const entrada = (c: CompraEvaluable, h: HallazgoJson | undefined, o: Partial<EntradaAceptar> = {}): EntradaAceptar => ({
  compra: c,
  hallazgo: h,
  proveedoresConocidos: conocidos(c),
  confirmar: true,
  dato: undefined,
  enMasa: false,
  ...o,
});

describe("CA-3 (D-6) · San Juan ISC marcado: la descarga, aceptar y el previo ven el mismo hallazgo", () => {
  const marca = { proveedoresIsc: [SAN_JUAN] };

  it("descarga con marca: R-ISC mover 20.00 de BI DG a ISC, respaldada por el XML (sin confirmación)", () => {
    const h = de(evaluar(SJ, marca), "R-ISC");
    expect(h).toBeDefined();
    expect(h!.sugerencia).toEqual({ tipo: "mover", origen: "biDg", destino: "isc", monto: "20.00" });
    expect(h!.requiereConfirmacion).toBe(false);
  });

  it("descarga y previo evalúan con el mismo contexto: mismo hallazgo (no depende de quién arma el contexto)", () => {
    expect(evaluar(SJ, marca)).toEqual(evaluar(SJ, { ...marca }));
    expect(evaluar(SJ, marca).filter((h) => h.regla === "R-ISC")).toHaveLength(1);
  });

  it("aceptar con la misma marca: aplica la sugerencia guardada (BI DG 80.00, ISC 20.00, total igual)", () => {
    const h = de(evaluar(SJ, marca), "R-ISC");
    const r = aceptarSugerenciaGuardada(entrada(SJ, h, marca));
    expect(r).toMatchObject({ ok: true, excluir: false, clasifica: false });
    if (!r.ok) return;
    expect(r.montos.biDg).toBe("80.00");
    expect(r.montos.isc).toBe("20.00");
    expect(r.montos.total).toBe("118.00");
  });

  it("aceptar en masa con la misma marca también aplica (respaldada, sin confirmación ni dato)", () => {
    const h = de(evaluar(SJ, marca), "R-ISC");
    expect(aceptarSugerenciaGuardada(entrada(SJ, h, { ...marca, enMasa: true }))).toMatchObject({ ok: true });
  });

  it("sin marca (la siguiente evaluación): la descarga ya no da R-ISC", () => {
    expect(de(evaluar(SJ), "R-ISC")).toBeUndefined();
    expect(de(evaluar(SJ, { proveedoresIsc: [] }), "R-ISC")).toBeUndefined();
  });

  it("sin marca: lo guardado antes con la marca es «revisar de nuevo» al aceptar (individual y en masa)", () => {
    const guardado = de(evaluar(SJ, marca), "R-ISC");
    expect(guardado).toBeDefined();
    expect(aceptarSugerenciaGuardada(entrada(SJ, guardado))).toEqual(REVISAR);
    expect(aceptarSugerenciaGuardada(entrada(SJ, guardado, { proveedoresIsc: [] }))).toEqual(REVISAR);
    expect(aceptarSugerenciaGuardada(entrada(SJ, guardado, { enMasa: true }))).toEqual(REVISAR);
  });

  it("la marca de otro RUC no vale para este proveedor", () => {
    expect(de(evaluar(SJ, { proveedoresIsc: [OTRO] }), "R-ISC")).toBeUndefined();
    const guardado = de(evaluar(SJ, marca), "R-ISC");
    expect(aceptarSugerenciaGuardada(entrada(SJ, guardado, { proveedoresIsc: [OTRO] }))).toEqual(REVISAR);
  });

  it("la marca se normaliza como el historial: espacios y minúsculas; una entrada fuera de gramática se omite sin tumbar el resto", () => {
    const sucia = { proveedoresIsc: [{ tipo: "6", numero: "no válido!" }, { tipo: "6", numero: " 20700000011 " }] };
    expect(de(evaluar(SJ, sucia), "R-ISC")).toBeDefined();
  });

  it("marcado y sin XML: hallazgo informativo (sin sugerencia) y aceptar es «revisar de nuevo»", () => {
    const h = de(evaluar(SJ_SIN_XML, marca), "R-ISC");
    expect(h).toBeDefined();
    expect(h!.sugerencia).toBeNull();
    expect(aceptarSugerenciaGuardada(entrada(SJ_SIN_XML, h, marca))).toEqual(REVISAR);
  });

  it("control: R-ISC por IGV 0 (la San Juan de 770.00) no depende de la marca: con o sin ella se acepta", () => {
    const c: CompraEvaluable = { ...SJ_SIN_XML, montos: { ...CERO, biDg: "770.00", total: "770.00" } };
    for (const extra of [{}, marca]) {
      const h = de(evaluar(c, extra), "R-ISC");
      expect(h?.sugerencia).toEqual({ tipo: "mover", origen: "biDg", destino: "isc", monto: "770.00" });
      expect(aceptarSugerenciaGuardada(entrada(c, h, extra))).toMatchObject({ ok: true });
    }
  });

  it("las marcas no se mutan", () => {
    const lista = [{ ...SAN_JUAN }];
    const copia = JSON.stringify(lista);
    evaluar(SJ, { proveedoresIsc: lista });
    aceptarSugerenciaGuardada(entrada(SJ, de(evaluar(SJ, { proveedoresIsc: lista }), "R-ISC"), { proveedoresIsc: lista }));
    expect(JSON.stringify(lista)).toBe(copia);
  });
});

describe("CA-2 · marca ICBPER y R-ICB apagable en la evaluación de compras", () => {
  const ICB = { tipo: "6", numero: "20700000053" } as const;
  const SIN_XML: CompraEvaluable = {
    ...SJ_SIN_XML,
    docNumero: "20700000053",
    numero: "3064",
    montos: { ...CERO, biDg: "100.00", igvDg: "18.00", total: "118.00" },
  };

  it("marcado, sin XML y con ICBPER 0.00: R-ICB como aviso (sin sugerencia); sin marca, nada", () => {
    const h = de(evaluar(SIN_XML, { proveedoresIcbper: [ICB] }), "R-ICB");
    expect(h).toBeDefined();
    expect(h!.sugerencia).toBeNull();
    expect(de(evaluar(SIN_XML), "R-ICB")).toBeUndefined();
    expect(de(evaluar(SIN_XML, { proveedoresIcbper: [] }), "R-ICB")).toBeUndefined();
  });

  it("aceptar un aviso de R-ICB (sin sugerencia) es «revisar de nuevo»; sin la marca tampoco hay qué aceptar", () => {
    const h = de(evaluar(SIN_XML, { proveedoresIcbper: [ICB] }), "R-ICB");
    expect(aceptarSugerenciaGuardada(entrada(SIN_XML, h, { proveedoresIcbper: [ICB] }))).toEqual(REVISAR);
    expect(aceptarSugerenciaGuardada(entrada(SIN_XML, h))).toEqual(REVISAR);
  });

  it("proveedoresIcbper fuera de gramática se omite (no tumba la descarga); una marca válida sigue valiendo", () => {
    const sucia = [{ tipo: "6", numero: "no válido!" }, { ...ICB }];
    expect(de(evaluar(SIN_XML, { proveedoresIcbper: sucia }), "R-ICB")).toBeDefined();
  });

  it("R-ICB apagada por el estudio: la descarga no la evalúa, ni con la marca", () => {
    expect(de(evaluar(SIN_XML, { proveedoresIcbper: [ICB], reglasApagadas: ["R-ICB"] }), "R-ICB")).toBeUndefined();
  });

  it("R-ICB apagada es un código válido para el estudio y no apaga R-ISC", () => {
    const apagadas = { proveedoresIsc: [SAN_JUAN], reglasApagadas: ["R-ICB" as const] };
    expect(() => crearEvaluarCompras([], { ...SIN_SIMULADO, ...apagadas })).not.toThrow();
    expect(de(evaluar(SJ, apagadas), "R-ISC")).toBeDefined();
  });
});
