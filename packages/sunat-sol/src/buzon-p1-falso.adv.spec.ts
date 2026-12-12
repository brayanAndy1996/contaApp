// 046 · T10 (adversario) · P-1 y cursor contra el SOL falso de T1 (marca leído al recibir detalle, `gendoc` o
// `bajarArchivo`). Ataques: leído que deja de serlo entre el listado y la apertura, segunda apertura, cursor forjado.
// T13: en 046 `bajarArchivo` no se pide nunca (adjuntos solo como metadatos `descargable: false`); B2 lo exige en TODO el
// servidor (también el `bajarArchivo` que el propio menú del SOL falso intenta), no solo para el mensaje abierto.
import { createHash } from "node:crypto";
import { ErrorDatos } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, credencial, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import { crearEntorno, crearSolFalso, errorDe, type Entorno, type SolFalso } from "../test/ayudas.js";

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

describe("adv 046 · no_leido con datos de la sesión", () => {
  it("B1 · listado lo da leído; en SOL vuelve a no leído antes de abrir (misma sesión): no se marca", async () => {
    const url = sol.urlPara({ buzon: {} });
    const buzon = sol.buzon(url);
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    const x = buzon.mensajes(2).find((m) => m.leido && m.adjuntos.length === 0)!;
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      buzon.fijarLeido(x.codMensaje, false);
      return errorDe(portal.obtenerMensaje(c, x.codMensaje, topes));
    });
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect((e as ErrorPortalSol | undefined)?.detalle).toBe("no_leido");
  });

  it("B2 · la segunda apertura del mismo código en la sesión: ErrorDatos y ninguna lectura más; ningún bajarArchivo llega nunca", async () => {
    const url = sol.urlPara({ buzon: {} });
    const buzon = sol.buzon(url);
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    const x = buzon.mensajes(2).find((m) => m.leido && m.adjuntos.length > 0)!;
    const { m, e } = await conSesion(portal, c, async () => {
      const m = await portal.obtenerMensaje(c, x.codMensaje, topes);
      return { m, e: await errorDe(portal.obtenerMensaje(c, x.codMensaje, topes)) };
    });
    expect(e).toBeInstanceOf(ErrorDatos);
    // Los adjuntos salen solo como metadatos: sin bytes, `descargable: false`.
    expect(m.adjuntos.length).toBeGreaterThan(0);
    for (const a of m.adjuntos) {
      expect(a).toMatchObject({ descargable: false });
      expect(a).not.toHaveProperty("bytes");
    }
    expect(sol.contadores.porMensaje[x.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    // Ni del mensaje autorizado ni de otro (el menú del SOL falso intenta un POST bajarArchivo propio).
    expect(sol.contadores.bajarArchivo).toBe(0);
    expect(Object.entries(sol.contadores.porMensaje).filter(([, r]) => r.bajarArchivo > 0)).toEqual([]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it("B3 · cerrarSesion con OTRO objeto (mismos valores) no toca la sesión ni lanza; la del objeto original cierra con su «Salir»", async () => {
    const url = sol.urlPara({ buzon: {} });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    await portal.listarMensajes(c, { cursor: null, limite: 5 });
    await expect(portal.cerrarSesion({ ...c })).resolves.toBeUndefined();
    expect(sol.contadores).toMatchObject({ sesionesAbiertas: 1, postSalida: 0 });
    await portal.cerrarSesion(c);
    expect(sol.contadores).toMatchObject({ sesionesAbiertas: 0, postSalida: 1 });
  });
});

describe("adv 046 · cursor forjado", () => {
  // La «suma de comprobación» es un SHA-256 con sal fija y pública: no autentica nada. Quien pueda escribir el cursor
  // guardado (BD) puede fabricar uno que el adaptador acepta como propio.
  const forjar = (tuplas: unknown): string => {
    const cuerpo = Buffer.from(JSON.stringify(tuplas), "utf8").toString("base64url");
    const suma = createHash("sha256").update(`contapp/sunat-sol/046/cursor/v1|${cuerpo}`).digest("base64url").slice(0, 16);
    return `c1.${cuerpo}.${suma}`;
  };

  it("B4 · un cursor que el adaptador no emitió (instante de 1990: oculta todo el buzón) se rechaza sin tocar SUNAT", async () => {
    const url = sol.urlPara({ buzon: {} });
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    const forjado = forjar([
      [1, null, Date.UTC(1990, 0, 2), 0],
      [1, null, null, 1],
    ]);
    const r = await conSesion(portal, c, () => errorDe(portal.listarMensajes(c, { cursor: forjado, limite: 200 })));
    // Si se acepta, la captura termina «completa» sin un solo mensaje (siguiente = null): huecos silenciosos (CA-4).
    expect(r).toBeInstanceOf(ErrorDatos);
    expect(sol.contadores.postLogin).toBe(0);
  });
});
