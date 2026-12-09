// 046 · T2 (rojo) · `PlaywrightSolPortal.obtenerMensaje` con P-1 = (b) (CA-8, CA-12): solo de mensajes que SUNAT ya da por
// leídos en el JSON de la misma sesión, con permiso de UNA lectura por `codMensaje`; `marcaLeido` siempre `false`; un no
// leído da `ErrorPortalSol("no_leido")` sin pedir nada a SUNAT. El detalle automático que el visor dispara para otro
// mensaje sigue bloqueado. El SOL falso marca leído cualquier detalle, `gendoc` o `bajarArchivo` que le lleguen.
import { ErrorSunat, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import type { EventoDiagnosticoSol } from "./diagnostico.js";
import { OP_BUZON, conSesion, crearPortal, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import {
  CRED_CANARIO,
  crearEntorno,
  crearSolFalso,
  errorDe,
  espiarSalidas,
  superficies,
  type BuzonFalso,
  type Entorno,
  type Escenario,
  type OpcionesBuzon,
  type SolFalso,
} from "../test/ayudas.js";

// T13: P-1 se prueba como quedará con el leído de `indEstado` confirmado; hoy (sin confirmar) `obtenerMensaje` responde
// `no_disponible` sin tocar SUNAT (ver `buzon-leido-sin-confirmar.spec.ts`).
vi.mock("./selectores.js", async (original) => ({ ...(await original<typeof import("./selectores.js")>()), INDICADOR_LEIDO_CONFIRMADO: true }));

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
  expect(ent.paginasAbiertas()).toBe(0);
});

const CANARIO = /CANARIO/i;
const BUZON_CANARIO: OpcionesBuzon = {
  notificaciones: 30, // T13: 25 filas por página (SOL real): 30 dan una 2.ª página
  asunto: (seq) => `CANARIO-ASUNTO-${seq}`,
  contenido: (cod) => `<html><body><p>CANARIO-CONTENIDO ${cod} fin.</p></body></html>`,
};
const ESCENARIO_CANARIO: Escenario = { buzon: BUZON_CANARIO };

function preparar(escenario: Escenario = ESCENARIO_CANARIO, op: Parameters<typeof crearPortal>[1] = {}) {
  const eventos: EventoDiagnosticoSol[] = [];
  const url = sol.urlPara(escenario);
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev), ...op });
  const buzon: BuzonFalso = sol.buzon(url);
  return { portal, buzon, eventos, cred: () => ({ ...CRED_CANARIO }) };
}

/** Un código leído sin adjunto, otro con adjunto, dos no leídos y uno leído de la segunda página del visor. */
function elegir(buzon: BuzonFalso) {
  const todos = buzon.mensajes(1);
  const leidoSin = todos.find((m) => m.leido && m.adjuntos.length === 0)!;
  const leidoCon = todos.find((m) => m.leido && m.adjuntos.length > 0)!;
  const noLeidos = buzon.noLeidos(1);
  const lejano = todos.slice(26).find((m) => m.leido && m.adjuntos.length === 0)!; // página 2 del visor (25 por página)
  return { leidoSin, leidoCon, noLeidos, primeroNoLeido: todos[0]!, lejano };
}

describe("un mensaje leído en SUNAT (CA-8)", () => {
  it("tras listarlo en la misma sesión: contenido, sin adjuntos, marcaLeido false, y SOLO su lectura llega a SUNAT", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { leidoSin, primeroNoLeido, noLeidos } = elegir(buzon);
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, leidoSin.codMensaje, topes);
    });
    expect(m.idSunat).toBe(leidoSin.codMensaje);
    expect(m.marcaLeido).toBe(false);
    expect(["texto", "html"]).toContain(m.contenido.formato);
    expect(m.contenido.cuerpo).toContain(`CANARIO-CONTENIDO ${leidoSin.codMensaje}`);
    expect(m.adjuntos).toEqual([]);
    // una lectura: un detalle y su contenido; nada más, y en particular nada del primero de la lista (no leído)
    expect(sol.contadores.porMensaje[leidoSin.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([leidoSin.codMensaje]);
    expect(sol.contadores.porMensaje[primeroNoLeido.codMensaje]).toBeUndefined();
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(buzon.noLeidos(1)).toEqual(noLeidos);
    expect(sol.contadores.postsVisor).toBe(0);
  });

  it("con adjunto: baja el archivo (una vez) con id, nombre y bytes", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { leidoCon } = elegir(buzon);
    const adj = leidoCon.adjuntos[0]!;
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, leidoCon.codMensaje, topes);
    });
    expect(m.marcaLeido).toBe(false);
    expect(m.adjuntos).toHaveLength(1);
    const a = m.adjuntos[0]!;
    expect(a).toMatchObject({ idSunat: adj.codArchivo, nombre: adj.nombre });
    expect("bytes" in a && Buffer.from(a.bytes).toString("latin1")).toBe(`%PDF-1.4 sintetico ${leidoCon.codMensaje} ${adj.codArchivo}`);
    expect(sol.contadores.porMensaje[leidoCon.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 1 });
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([leidoCon.codMensaje]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it.each([
    ["maxBytesAdjunto", { maxBytesAdjunto: 5, maxBytesMensaje: 5_000_000 }],
    ["maxBytesMensaje", { maxBytesAdjunto: 1_000_000, maxBytesMensaje: 5 }],
  ] as const)("topes de 023 (%s): el adjunto que no cabe sale como omitido por tamaño, sin bytes", async (_n, limites) => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { leidoCon } = elegir(buzon);
    const m = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return portal.obtenerMensaje(c, leidoCon.codMensaje, limites);
    });
    expect(m.adjuntos).toEqual([{ idSunat: leidoCon.adjuntos[0]!.codArchivo, nombre: leidoCon.adjuntos[0]!.nombre, omitido: "tamano" }]);
    expect(m.marcaLeido).toBe(false);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it("en una sesión nueva sin listado previo (como el trabajo «Abrir»): el portal lo busca en el JSON, aunque esté en la 2.ª página", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { lejano, noLeidos } = elegir(buzon);
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, lejano.codMensaje, topes));
    expect(m.idSunat).toBe(lejano.codMensaje);
    expect(m.contenido.cuerpo).toContain(`CANARIO-CONTENIDO ${lejano.codMensaje}`);
    expect(sol.contadores.porMensaje[lejano.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([lejano.codMensaje]);
    expect(sol.contadores.listados.some((l) => l.page >= 2)).toBe(true);
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(buzon.noLeidos(1)).toEqual(noLeidos);
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
  });

  it("un mensaje leído de la bandeja de mensajes (tipoMsj 2) también se abre", async () => {
    const { portal, buzon, cred } = preparar({ buzon: { ...BUZON_CANARIO, notificaciones: 25, mensajes: 5, mensajesNoLeidos: [1] } });
    const c = cred();
    const leido = buzon.mensajes(2).find((m) => m.leido)!;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, leido.codMensaje, topes));
    expect(m.idSunat).toBe(leido.codMensaje);
    expect(m.marcaLeido).toBe(false);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([leido.codMensaje]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });
});

describe("el permiso vale para ese codMensaje y una sola vez (CA-8)", () => {
  it("después de abrirlo, el detalle automático del visor para otro mensaje sigue bloqueado", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { leidoSin, noLeidos } = elegir(buzon);
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      await portal.obtenerMensaje(c, leidoSin.codMensaje, topes);
      // otra lectura del listado en la misma sesión: el visor vuelve a pedir el detalle del primero (no leído)
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
    });
    expect(sol.contadores.porMensaje[leidoSin.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([leidoSin.codMensaje]);
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(buzon.noLeidos(1)).toEqual(noLeidos);
    expect(sol.contadores.consultarAlertas).toBe(0);
  });

  it("dos mensajes distintos en la misma sesión: cada uno con su propia lectura, y nada más", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { leidoSin, leidoCon } = elegir(buzon);
    await conSesion(portal, c, async () => {
      await portal.obtenerMensaje(c, leidoSin.codMensaje, topes);
      await portal.obtenerMensaje(c, leidoCon.codMensaje, topes);
    });
    expect(sol.contadores.porMensaje[leidoSin.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(sol.contadores.porMensaje[leidoCon.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 1 });
    expect(Object.keys(sol.contadores.porMensaje).sort()).toEqual([leidoSin.codMensaje, leidoCon.codMensaje].sort());
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });
});

describe("un mensaje no leído en SUNAT: ErrorPortalSol(no_leido) sin pedir nada (CA-8, RF-126)", () => {
  it.each([
    ["con el listado previo en la misma sesión", true],
    ["en una sesión nueva", false],
  ] as const)("el primero de la lista, %s", async (_n, listarAntes) => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const { primeroNoLeido, noLeidos } = elegir(buzon);
    const e = await conSesion(portal, c, async () => {
      if (listarAntes) await portal.listarMensajes(c, { cursor: null, limite: 200 });
      return errorDe(portal.obtenerMensaje(c, primeroNoLeido.codMensaje, topes));
    });
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(clasificarError(e)).toEqual({ clase: "portal", motivo: "portal_cambio" }); // sin reintento
    expect(sol.contadores).toMatchObject({ obtenerDetalle: 0, gendoc: 0, bajarArchivo: 0, lecturas: 0, postsVisor: 0, consultarAlertas: 0 });
    expect(sol.contadores.porMensaje[primeroNoLeido.codMensaje]).toBeUndefined();
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(buzon.noLeidos(1)).toEqual(noLeidos);
  });

  it("otro no leído (4.º de la lista) y, tras fallar, un reintento tampoco pide nada", async () => {
    const { portal, buzon, cred } = preparar();
    const c = cred();
    const otro = elegir(buzon).noLeidos[1]!;
    const e1 = await conSesion(portal, c, async () => {
      const a = await errorDe(portal.obtenerMensaje(c, otro, topes));
      const b = await errorDe(portal.obtenerMensaje(c, otro, topes));
      expect((b as ErrorPortalSol).detalle).toBe("no_leido");
      return a;
    });
    expect((e1 as ErrorPortalSol).detalle).toBe("no_leido");
    expect(sol.contadores).toMatchObject({ lecturas: 0, postsVisor: 0 });
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it("en la bandeja de mensajes, un no leído tampoco se abre", async () => {
    const { portal, buzon, cred } = preparar({ buzon: { notificaciones: 25, mensajes: 5, mensajesNoLeidos: [1] } });
    const c = cred();
    const noLeido = buzon.noLeidos(2)[0]!;
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, noLeido, topes)));
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(sol.contadores.lecturas).toBe(0);
    expect(buzon.noLeidos(2)).toEqual([noLeido]);
  });

  it("si el JSON no trae el indicador de leído no se puede saber: error y ninguna lectura", async () => {
    const { portal, buzon, cred } = preparar("buzon_sin_leido");
    const c = cred();
    const cualquiera = buzon.mensajes(1)[1]!.codMensaje;
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, cualquiera, topes)));
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(clasificarError(e).clase).not.toBe("transitorio");
    expect(sol.contadores.lecturas).toBe(0);
  });
});

describe("códigos que no deben llegar a SUNAT (CA-6, CA-8)", () => {
  it("un código que no está en el buzón: error sin reintento y ninguna lectura", async () => {
    const { portal, cred } = preparar();
    const c = cred();
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, "7999999", topes)));
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(clasificarError(e).clase).not.toBe("transitorio");
    expect(sol.contadores).toMatchObject({ lecturas: 0, postsVisor: 0 });
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it.each([
    ["ruta y etiquetas", '../../etc/passwd"><script>x</script>'],
    ["otro parámetro pegado", "7000022&codigoMensaje=7000000"],
    ["otro parámetro codificado", "7000022%26codigoMensaje%3D7000000"],
    ["salto de línea", "7000022\n"],
    ["punto y coma", "7000022;jsessionid=x"],
    ["vacío", ""],
    ["demasiado largo", "7".repeat(200)],
    ["con NUL", "7000\u0000022"],
  ] as const)("idSunat con %s: se rechaza sin pedir nada y sin repetirlo en el error", async (_n, hostil) => {
    const { portal, cred } = preparar();
    const c = cred();
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, hostil, topes)));
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(clasificarError(e).clase).not.toBe("transitorio");
    expect(sol.contadores).toMatchObject({ lecturas: 0, postsVisor: 0, consultarAlertas: 0 });
    expect(sol.contadores.marcadosLeido).toEqual([]);
    if (hostil.length >= 8) for (const t of superficies(e)) expect(t.includes(hostil)).toBe(false);
  });
});

describe("secretos al abrir un mensaje (CA-12)", () => {
  it("canarios en asunto, contenido, RUC, usuario y clave: ni la consola, ni los errores, ni los eventos los repiten", async () => {
    const { portal, buzon, cred, eventos } = preparar();
    const c = cred();
    const { leidoSin, primeroNoLeido } = elegir(buzon);
    const espia = espiarSalidas();
    let escrito = "";
    let error: unknown;
    try {
      await conSesion(portal, c, async () => {
        await portal.obtenerMensaje(c, leidoSin.codMensaje, topes);
        error = await errorDe(portal.obtenerMensaje(c, primeroNoLeido.codMensaje, topes));
      });
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect((error as ErrorPortalSol).detalle).toBe("no_leido");
    for (const [i, t] of superficies(error).entries()) expect(CANARIO.test(t), `error, superficie ${i}`).toBe(false);
    expect(CANARIO.test(escrito), "consola, stdout y stderr").toBe(false);
    expect(CANARIO.test(JSON.stringify(eventos)), "eventos de diagnóstico").toBe(false);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });
});
