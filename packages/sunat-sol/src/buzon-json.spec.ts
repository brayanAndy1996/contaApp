// 046 · T2 (rojo) · JSON hostil del listado (CA-6, CA-12, RNF-044). Cualquier respuesta de `listNotiMenPag` fuera de forma
// da `ErrorPortalSol("formato")` (clase «portal»: no se reintenta) y no devuelve nada de esa página; la fecha ilegible no es
// error (U-1 de 023). Los canarios en asunto, RUC, usuario y clave no salen en errores, consola ni eventos de diagnóstico.
import { ErrorPortal, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, esperarSinLecturas, esperarVisorLimpio, ISO_CON_ZONA } from "../test/portal-buzon.js";
import {
  CRED_CANARIO,
  crearEntorno,
  crearSolFalso,
  errorDe,
  espiarSalidas,
  superficies,
  type Entorno,
  type SolFalso,
  type VarianteHostil,
} from "../test/ayudas.js";
import type { EventoDiagnosticoSol } from "./diagnostico.js";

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

const CANARIO = /CANARIO/i;
/** El `codMensaje` hostil de la variante `codigo_fuera_patron` y sus pedazos. */
const COD_HOSTIL = /passwd|<script>/i;

const asuntoCanario = (seq: number): string => `CANARIO-ASUNTO-${seq}`;

function preparar(variante: VarianteHostil, enPagina?: number) {
  const eventos: EventoDiagnosticoSol[] = [];
  const url = sol.urlPara({
    base: "buzon_json_hostil",
    // T13: 25 filas por página (SOL real): con la variante en la página 2 hacen falta 30 mensajes.
    buzon: { hostil: { variante, ...(enPagina === undefined ? {} : { enPagina }) }, asunto: asuntoCanario, ...(enPagina === 2 ? { notificaciones: 30 } : {}) },
  });
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev) });
  return { portal, eventos };
}

const FORMATO_ROTO: VarianteHostil[] = [
  "tipos",
  "campos_faltantes",
  "proto",
  "codigo_fuera_patron",
  "asunto_control",
  "fechas_no_descendentes",
  "sobre_tope",
  "cuerpo_gigante",
  "json_invalido",
  "html",
  "total_inconsistente",
];

describe("JSON hostil → ErrorPortalSol(formato) sin reintento (CA-6)", () => {
  it.each(FORMATO_ROTO)("%s: formato, nada devuelto, nada leído, sin fugas", async (variante) => {
    const { portal, eventos } = preparar(variante);
    const espia = espiarSalidas();
    const cred = { ...CRED_CANARIO };
    let e: unknown;
    let escrito = "";
    try {
      e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("formato");
    expect(e).toBeInstanceOf(ErrorPortal);
    expect(clasificarError(e)).toEqual({ clase: "portal", motivo: "portal_cambio" }); // no se reintenta
    expect((e as { cause?: unknown }).cause).toBeUndefined();
    // CA-12: ni el asunto, ni el RUC, usuario o clave, ni el código hostil aparecen en ninguna superficie
    for (const [i, t] of superficies(e).entries()) {
      expect(CANARIO.test(t), `error, superficie ${i}`).toBe(false);
      expect(COD_HOSTIL.test(t), `error (código), superficie ${i}`).toBe(false);
    }
    expect(CANARIO.test(escrito) || COD_HOSTIL.test(escrito), "consola, stdout y stderr").toBe(false);
    const diag = JSON.stringify(eventos);
    expect(CANARIO.test(diag) || COD_HOSTIL.test(diag), "eventos de diagnóstico").toBe(false);
    esperarSinLecturas(sol);
    expect(sol.contadores.sesionesAbiertas).toBe(0);
  });

  it.each(["tipos", "codigo_fuera_patron", "campos_faltantes"] as const)(
    "%s en la página 2: la llamada entera falla con formato (no se devuelve la página 1 a medias)",
    async (variante) => {
      const { portal } = preparar(variante, 2);
      const cred = { ...CRED_CANARIO };
      const e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
      expect(e).toBeInstanceOf(ErrorPortalSol);
      expect((e as ErrorPortalSol).detalle).toBe("formato");
      esperarSinLecturas(sol);
    },
  );

  it("proto: no contamina Object.prototype ni los objetos nuevos", async () => {
    const { portal } = preparar("proto");
    const cred = { ...CRED_CANARIO };
    await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    const vacio = {} as Record<string, unknown>;
    expect(vacio["polluted"]).toBeUndefined();
    expect(vacio["indEstado"]).toBeUndefined(); // T13: el campo del leído en la forma real
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, "polluted")).toBe(false);
  });

  it("tras un formato roto, la siguiente captura (otra credencial, otro trabajo) con datos sanos funciona", async () => {
    const url = sol.urlPara({ base: "buzon_json_hostil", buzon: { hostil: { variante: "json_invalido", enPagina: 1 } } });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c1 = { ...CRED_CANARIO };
    const e = await conSesion(portal, c1, () => errorDe(portal.listarMensajes(c1, { cursor: null, limite: 200 })));
    expect((e as ErrorPortalSol).detalle).toBe("formato");
    // otra URL sin hostilidad en el mismo servidor
    const sano = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: sol.urlPara("ok") });
    const c2 = { ...CRED_CANARIO };
    const p = await conSesion(sano, c2, () => sano.listarMensajes(c2, { cursor: null, limite: 200 }));
    expect(p.mensajes).toHaveLength(25);
  });
});

describe("fecha ilegible (U-1 de 023, CA-6)", () => {
  it("no es error: el mensaje sale con una fecha que 023 sabrá que no es ISO, y los demás con su fecha", async () => {
    const url = sol.urlPara({ base: "buzon_json_hostil", buzon: { hostil: { variante: "fecha_ilegible" } } });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const cred = { ...CRED_CANARIO };
    const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    const esperados = sol.buzon(url).mensajes(2);
    expect(p.mensajes).toHaveLength(25);
    expect(p.mensajes.map((m) => m.idSunat)).toEqual(esperados.map((m) => m.codMensaje));
    expect(p.mensajes[0]!.fecha).not.toMatch(ISO_CON_ZONA); // no se inventa una fecha
    for (const m of p.mensajes.slice(1)) expect(m.fecha).toMatch(ISO_CON_ZONA);
    esperarSinLecturas(sol);
  });
});

describe("secretos en un listado correcto (CA-12)", () => {
  it("canarios en asunto, RUC, usuario y clave: ni la consola ni los eventos de diagnóstico los repiten", async () => {
    const eventos: EventoDiagnosticoSol[] = [];
    const url = sol.urlPara({ buzon: { asunto: asuntoCanario, contenido: (cod) => `<p>CANARIO-CONTENIDO ${cod}</p>` } });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev) });
    const cred = { ...CRED_CANARIO };
    const espia = espiarSalidas();
    let escrito = "";
    let p;
    try {
      p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect(p.mensajes[0]!.asunto).toMatch(CANARIO); // el dato sí llega a quien lo pidió (es el asunto del mensaje)
    expect(CANARIO.test(escrito), "consola, stdout y stderr").toBe(false);
    expect(CANARIO.test(JSON.stringify(eventos)), "eventos de diagnóstico").toBe(false);
    esperarSinLecturas(sol);
  });
});
