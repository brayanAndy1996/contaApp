// 046 · T2 (rojo) · Sesión por trabajo y errores del buzón (CA-7, CA-9, CA-12, O-5). Una captura = UN login y UN «Salir»
// (`cerrarSesion`, que el procesador llama en `finally`); dos clientes nunca comparten sesión; y cada situación rara del portal
// termina en su error, sin reintento cuando es del portal y con reintento cuando es transitoria. Chromium real + SOL falso.
import { ErrorCredencial, ErrorTransitorio, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorConfiguracionSol, ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import * as paquete from "./index.js";
import {
  OP_BUZON,
  capturaCompleta,
  codigos,
  conSesion,
  credencial,
  crearPortal,
  esperarSinLecturas,
  esperarVisorLimpio,
} from "../test/portal-buzon.js";
import {
  CANARIOS,
  CRED_CANARIO,
  crearEntorno,
  crearSolFalso,
  errorDe,
  espiarSalidas,
  superficies,
  type Entorno,
  type Escenario,
  type SolFalso,
} from "../test/ayudas.js";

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

function preparar(escenario: Escenario, op: Parameters<typeof crearPortal>[1] = {}) {
  const url = sol.urlPara(escenario);
  return { portal: crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, ...op }), buzon: sol.buzon(url) };
}
const CANARIO = /CANARIO/i;

describe("API pública", () => {
  it("`PlaywrightSolPortal` sale del index del paquete (lo importa el worker)", () => {
    expect(typeof (paquete as unknown as Record<string, unknown>)["PlaywrightSolPortal"]).toBe("function");
  });

  it.each([
    ["maxPaginasPortal 0", { maxPaginasPortal: 0 }],
    ["maxPaginasPortal negativo", { maxPaginasPortal: -1 }],
    ["maxPaginasPortal fraccionario", { maxPaginasPortal: 1.5 }],
    ["maxPaginasPortal NaN", { maxPaginasPortal: Number.NaN }],
    ["msTotalCaptura 0", { msTotalCaptura: 0 }],
    ["msTotalCaptura negativo", { msTotalCaptura: -5 }],
    ["msTotalCaptura Infinity", { msTotalCaptura: Number.POSITIVE_INFINITY }],
    ["msPorPaso 0", { msPorPaso: 0 }],
  ] as const)("opciones no válidas (%s): ErrorConfiguracionSol('opciones') al construir", (_n, op) => {
    expect(() => crearPortal(ent.pool, op)).toThrow(ErrorConfiguracionSol);
    try {
      crearPortal(ent.pool, op);
    } catch (e) {
      expect((e as ErrorConfiguracionSol).motivo).toBe("opciones");
    }
  });

  it("urlInicio fuera de SUNAT y de 127.0.0.1: ErrorConfiguracionSol('url_inicio') sin repetir la URL", () => {
    const hostil = "https://evil.example.com/canario-url";
    let e: unknown;
    try {
      crearPortal(ent.pool, { urlInicio: hostil });
    } catch (x) {
      e = x;
    }
    expect(e).toBeInstanceOf(ErrorConfiguracionSol);
    expect((e as ErrorConfiguracionSol).motivo).toBe("url_inicio");
    for (const t of superficies(e)) expect(t).not.toContain("canario-url");
  });

  it("con DEBUG de Playwright activo el portal se niega a arrancar", () => {
    const previo = process.env.DEBUG;
    process.env.DEBUG = "pw:api";
    try {
      expect(() => crearPortal(ent.pool, {})).toThrow(ErrorConfiguracionSol);
    } finally {
      if (previo === undefined) delete process.env.DEBUG;
      else process.env.DEBUG = previo;
    }
  });

  it("sin opciones se puede construir (no lanza el navegador hasta usarlo)", () => {
    expect(() => crearPortal(ent.pool, {})).not.toThrow();
  });
});

describe("una sesión por trabajo (CA-7)", () => {
  it("una captura de 4 páginas hace un login y un «Salir»", async () => {
    const { portal } = preparar({ buzon: { notificaciones: 40, tamanoPagina: 10 } });
    const cred = credencial();
    const p = await portal.listarMensajes(cred, { cursor: null, limite: 200 });
    try {
      expect(p.mensajes).toHaveLength(40);
      expect(sol.contadores).toMatchObject({ postLogin: 1, sesionesCreadas: 1, sesionesAbiertas: 1, postSalida: 0 });
      expect(ent.contextosAbiertos()).toBe(1);
    } finally {
      await portal.cerrarSesion(cred);
    }
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
    expect(ent.contextosAbiertos()).toBe(0);
    esperarSinLecturas(sol);
  });

  it("varias llamadas con la misma credencial (los cursores de una captura) comparten la sesión", async () => {
    const { portal, buzon } = preparar("buzon_450");
    const cred = credencial();
    const { paginas, mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred, 200));
    expect(paginas).toHaveLength(3);
    expect(codigos(mensajes)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
    expect(sol.contadores).toMatchObject({ postLogin: 1, sesionesCreadas: 1, postSalida: 1, sesionesAbiertas: 0 });
  }, 90_000);

  it("cerrarSesion es idempotente: la segunda llamada no repite «Salir» ni lanza", async () => {
    const { portal } = preparar("ok");
    const cred = credencial();
    await portal.listarMensajes(cred, { cursor: null, limite: 200 });
    await portal.cerrarSesion(cred);
    await expect(portal.cerrarSesion(cred)).resolves.toBeUndefined();
    expect(sol.contadores.postSalida).toBe(1);
  });

  it("cerrarSesion de una credencial sin sesión no hace nada ni abre el portal", async () => {
    const { portal } = preparar("ok");
    await expect(portal.cerrarSesion(credencial())).resolves.toBeUndefined();
    expect(sol.contadores).toMatchObject({ postLogin: 0, sesionesCreadas: 0, postSalida: 0 });
  });

  it("después de cerrarSesion, la siguiente llamada abre una sesión nueva", async () => {
    const { portal } = preparar("ok");
    const cred = credencial();
    await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect(sol.contadores).toMatchObject({ postLogin: 2, postSalida: 2, sesionesAbiertas: 0 });
  });

  it("si la lectura falla, cerrarSesion deja el contexto cerrado y hace su «Salir»", async () => {
    const { portal } = preparar({ base: "buzon_json_hostil", buzon: { hostil: { variante: "tipos" } } });
    const cred = credencial();
    const e = await errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect((e as ErrorPortalSol).detalle).toBe("formato");
    await portal.cerrarSesion(cred);
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
    expect(ent.contextosAbiertos()).toBe(0);
    expect(ent.paginasAbiertas()).toBe(0);
  });

  it("si el portal cae con la sesión abierta, cerrarSesion no lanza y no deja contextos", async () => {
    const { portal } = preparar("ok");
    const cred = credencial();
    await portal.listarMensajes(cred, { cursor: null, limite: 200 });
    await sol.cerrar(); // el portal cae
    await expect(portal.cerrarSesion(cred)).resolves.toBeUndefined();
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("dos clientes nunca comparten sesión: cada RUC tiene su login, sus listados y su «Salir»", async () => {
    const { portal } = preparar("ok");
    const a = credencial("20111111111");
    const b = credencial("20222222222");
    try {
      const pa = await portal.listarMensajes(a, { cursor: null, limite: 10 });
      const pb = await portal.listarMensajes(b, { cursor: null, limite: 10 });
      expect(pa.mensajes).toHaveLength(10);
      expect(pb.mensajes).toHaveLength(10);
      expect(sol.contadores).toMatchObject({ postLogin: 2, sesionesCreadas: 2, sesionesAbiertas: 2 });
      expect(sol.contadores.listadosPorRuc["20111111111"]).toBeGreaterThan(0);
      expect(sol.contadores.listadosPorRuc["20222222222"]).toBeGreaterThan(0);
      // la continuación de A sigue en la sesión de A (no abre otra)
      await portal.listarMensajes(a, { cursor: pa.siguiente, limite: 10 });
      expect(sol.contadores.postLogin).toBe(2);
      await portal.cerrarSesion(a);
      expect(sol.contadores).toMatchObject({ postSalida: 1, sesionesAbiertas: 1 });
      // B sigue usable
      await portal.listarMensajes(b, { cursor: pb.siguiente, limite: 10 });
      expect(sol.contadores.postLogin).toBe(2);
    } finally {
      await portal.cerrarSesion(a);
      await portal.cerrarSesion(b);
    }
    expect(sol.contadores).toMatchObject({ postSalida: 2, sesionesAbiertas: 0 });
  }, 60_000);

  it("clave rechazada: ErrorCredencial (no reintento) y no queda sesión que cerrar", async () => {
    const { portal } = preparar("clave_rechazada");
    const cred = credencial();
    const e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    expect(e).toBeInstanceOf(ErrorCredencial);
    expect(sol.contadores).toMatchObject({ postLogin: 1, sesionesAbiertas: 0 });
    expect(sol.contadores.visorMaster).toBe(0);
  });
});

describe("errores del buzón (CA-9)", () => {
  it("menú sin la opción del buzón: perfil_insuficiente, sin reintento y sin tocar la credencial", async () => {
    const { portal } = preparar("sin_opcion_buzon");
    const cred = { ...CRED_CANARIO };
    const espia = espiarSalidas();
    let e: unknown;
    let escrito = "";
    try {
      e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("perfil_insuficiente");
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(clasificarError(e).clase).toBe("portal");
    expect(sol.contadores).toMatchObject({ clicBuzon: 0, visorMaster: 0, listNotiMenPag: 0, clicIrBuzon: 0 });
    for (const t of [...superficies(e), escrito]) expect(CANARIO.test(t)).toBe(false);
    expect(sol.contadores.sesionesAbiertas).toBe(0);
  });

  it("visor con otra pantalla: pantalla_desconocida, sin pulsar nada y sin repetir lo tecleado", async () => {
    const { portal } = preparar("visor_desconocido");
    const cred = { ...CRED_CANARIO };
    const espia = espiarSalidas();
    let e: unknown;
    let escrito = "";
    try {
      e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    } finally {
      escrito = espia.texto();
      espia.restaurar();
    }
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("pantalla_desconocida");
    expect(clasificarError(e).clase).toBe("portal");
    expect(sol.contadores.clicDesconocida).toBe(0);
    for (const [i, t] of [...superficies(e), escrito].entries()) {
      expect(CANARIO.test(t), `superficie ${i}`).toBe(false);
    }
    expect(sol.contadores.ultimoLogin?.clave).toBe(CANARIOS.clave); // la prueba no es vacía
    esperarSinLecturas(sol);
  });

  it("visor que no responde: ErrorTransitorio(timeout) dentro del presupuesto, y la sesión se cierra", async () => {
    const { portal } = preparar("visor_colgado", { msTotalCaptura: 8_000 });
    const cred = credencial();
    const t0 = Date.now();
    const e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    expect(Date.now() - t0).toBeLessThan(24_000);
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("timeout");
    expect(clasificarError(e).clase).toBe("transitorio"); // lo reintenta la cola (008)
    expect(sol.contadores.listNotiMenPag).toBeGreaterThanOrEqual(1); // la petición sí salió
    expect(sol.contadores.sesionesAbiertas).toBe(0);
    esperarSinLecturas(sol);
  }, 40_000);

  it.each([500, 1500, 3000])(
    "«datos de contacto» que aparece %i ms después del menú estable (O-5): se resuelve con su botón, sin alerta falsa",
    async (retrasoIntermediaMs) => {
      await sol.cerrar();
      sol = await crearSolFalso({ retrasoIntermediaMs });
      const { portal, buzon } = preparar("intermedia_tardia");
      const cred = credencial();
      const p = await portal.listarMensajes(cred, { cursor: null, limite: 200 });
      // «Salir» no queda tapado por la intermedia: no es un `pantalla_desconocida` falso
      await expect(portal.cerrarSesion(cred)).resolves.toBeUndefined();
      expect(codigos(p.mensajes)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
      expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0, clicIrBuzon: 0, registroInscripcion: 0 });
      esperarSinLecturas(sol);
    },
    60_000,
  );
});
