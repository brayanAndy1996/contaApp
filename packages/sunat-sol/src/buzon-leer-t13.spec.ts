// 046 · T13 · `obtenerMensaje` (P-1 b) contra el SOL falso, tras la corrida `leer` en SOL real («abriendo mensaje por
// mensaje»): el portal solo navega con pestañas y flechas (nunca pulsa una fila del visor, que en SOL abre ESE mensaje), y la
// única lectura que llega a SUNAT es la del mensaje autorizado; los detalles que el visor pide solo tras cada listado (el
// primero de cada página) se abortan. Si falla, el diagnóstico dice en qué paso (`fallo_lectura`), sin valores.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EventoDiagnosticoSol } from "./diagnostico.js";
import { ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import { CRED_CANARIO, CANARIOS, crearEntorno, crearSolFalso, errorDe, type Entorno, type OpcionesBuzon, type SolFalso } from "../test/ayudas.js";

let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso();
});
afterEach(async () => {
  await sol.cerrar();
  esperarVisorLimpio(sol);
  expect(ent.contextosAbiertos()).toBe(0);
});

/** Dos bandejas con varias páginas, no leídos en las dos y canarios en asunto y contenido. */
const BUZON: OpcionesBuzon = {
  notificaciones: 60, // 3 páginas de 25
  mensajes: 30, // 2 páginas
  noLeidos: [0, 26],
  mensajesNoLeidos: [0],
  asunto: (seq) => `CANARIO-ASUNTO-${seq}`,
  contenido: (cod) => `<html><body><p>CANARIO-CONTENIDO ${cod}</p></body></html>`,
};

function preparar(buzon: OpcionesBuzon = BUZON) {
  const eventos: EventoDiagnosticoSol[] = [];
  const url = sol.urlPara({ buzon });
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev) });
  return { portal, eventos, buzonFalso: sol.buzon(url), cred: () => ({ ...CRED_CANARIO }) };
}

const sinValores = (eventos: readonly EventoDiagnosticoSol[], valores: readonly string[]): void => {
  const texto = JSON.stringify(eventos);
  for (const v of [...valores, ...Object.values(CANARIOS)]) expect(texto).not.toContain(v);
  expect(texto).not.toMatch(/CANARIO/i);
};

describe("leer (P-1) solo con pestañas y flechas: la única lectura que llega es la del mensaje autorizado", () => {
  it("un leído de la 2.ª página de mensajes, tras listar todo: 0 clics en filas y solo SU detalle/contenido llega", async () => {
    const { portal, eventos, buzonFalso, cred } = preparar();
    const c = cred();
    const objetivo = buzonFalso.mensajes(1).slice(26).find((m) => m.leido)!;
    const noLeidos2 = buzonFalso.noLeidos(2);
    const noLeidos1 = buzonFalso.noLeidos(1);
    const m = await conSesion(portal, c, async () => {
      let cursor: string | null = null;
      do cursor = (await portal.listarMensajes(c, { cursor, limite: 200 })).siguiente;
      while (cursor !== null);
      return portal.obtenerMensaje(c, objetivo.codMensaje, topes);
    });
    expect(m.idSunat).toBe(objetivo.codMensaje);
    expect(m.marcaLeido).toBe(false);
    // Navegación: solo la opción del buzón, pestañas y «siguiente»; nunca una fila (el visor abriría ESE mensaje).
    expect(sol.contadores.clicFila).toBe(0);
    expect(sol.contadores.clicTab).toBeGreaterThan(0);
    expect(sol.contadores.clicSiguiente).toBeGreaterThan(0);
    // Lecturas que llegaron: solo las del objetivo, una vez cada una.
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([objetivo.codMensaje]);
    expect(sol.contadores.porMensaje[objetivo.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(buzonFalso.noLeidos(2)).toEqual(noLeidos2);
    expect(buzonFalso.noLeidos(1)).toEqual(noLeidos1);
    // El visor sí pidió el detalle del primero de cada listado: la guarda lo abortó (no llegó).
    const abortadas = eventos.filter((e) => e.tipo === "abortado_guarda" && e.motivo === "lectura");
    expect(abortadas.length).toBeGreaterThan(sol.contadores.listados.length);
    expect(eventos.some((e) => e.tipo === "fallo_lectura")).toBe(false);
    sinValores(eventos, [objetivo.codMensaje]);
  });

  it("con adjunto, en una sesión nueva: solo su detalle, contenido y archivo; nada de los demás", async () => {
    const { portal, buzonFalso, cred } = preparar();
    const c = cred();
    const objetivo = buzonFalso.mensajes(2).slice(1).find((m) => m.leido && m.adjuntos.length > 0)!;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, objetivo.codMensaje, topes));
    expect(m.adjuntos).toHaveLength(objetivo.adjuntos.length);
    expect(sol.contadores.clicFila).toBe(0);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([objetivo.codMensaje]);
    expect(sol.contadores.porMensaje[objetivo.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: objetivo.adjuntos.length });
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });
});

describe("leer: el diagnóstico dice en qué paso falló (fallo_lectura), sin valores", () => {
  it("detalle con otra forma (como en SOL real): formato en parseo_detalle; solo llegó SU detalle, sin contenido", async () => {
    const { portal, eventos, buzonFalso, cred } = preparar({
      ...BUZON,
      detalle: (cod) => JSON.stringify({ estadoRespuesta: null, objMensaje: { codMensaje: Number(cod), desAsunto: "CANARIO-DET" } }),
    });
    const c = cred();
    const objetivo = buzonFalso.mensajes(2).find((m) => m.leido)!;
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, objetivo.codMensaje, topes)));
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("formato");
    expect(eventos.filter((x) => x.tipo === "fallo_lectura")).toEqual([
      expect.objectContaining({ tipo: "fallo_lectura", paso: "parseo_detalle", claseError: "ErrorPortalSol" }),
    ]);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([objetivo.codMensaje]);
    expect(sol.contadores.porMensaje[objetivo.codMensaje]).toEqual({ detalle: 1, gendoc: 0, bajarArchivo: 0 });
    expect(sol.contadores.clicFila).toBe(0);
    expect(sol.contadores.marcadosLeido).toEqual([]);
    sinValores(eventos, [objetivo.codMensaje]);
  });

  it("un no leído: no_leido en el paso buscar, sin ninguna lectura", async () => {
    const { portal, eventos, buzonFalso, cred } = preparar();
    const c = cred();
    const noLeido = buzonFalso.noLeidos(2)[1]!;
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, noLeido, topes)));
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(eventos.filter((x) => x.tipo === "fallo_lectura").map((x) => x.paso)).toEqual(["buscar"]);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
    sinValores(eventos, [noLeido]);
  });
});
