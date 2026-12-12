// 046 · T13 · El cerrojo de P-1: si el valor «leído» de `indEstado` dejara de estar confirmado (`INDICADOR_LEIDO_CONFIRMADO`
// en `false`; hoy está en `true`, confirmado en SOL real), `obtenerMensaje` responde `no_disponible` sin login ni pedido
// alguno, y el listado sigue funcionando. Aquí se fuerza `false` con un mock (el resto de las pruebas usan la configuración
// real). Además, si la navegación del visor falla, el diagnóstico trae el inventario seguro del frame del visor.
import { clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventoDiagnosticoSol } from "./diagnostico.js";
import { ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, credencial, esperarSinLecturas, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import { crearEntorno, crearSolFalso, errorDe, type Entorno, type SolFalso } from "../test/ayudas.js";

vi.mock("./selectores.js", async (original) => ({ ...(await original<typeof import("./selectores.js")>()), INDICADOR_LEIDO_CONFIRMADO: false }));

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

describe("P-1 cerrado si el leído no estuviera confirmado (T13)", () => {
  it("obtenerMensaje de un leído: no_disponible (clase portal), sin login, sin sesión y sin ninguna lectura", async () => {
    const url = sol.urlPara("ok");
    const leido = sol.buzon(url).mensajes(2).find((m) => m.leido)!;
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, leido.codMensaje, topes)));
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("no_disponible");
    expect(clasificarError(e).clase).toBe("portal");
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 0, postLogin: 0, listNotiMenPag: 0, marcadosLeido: [] });
    esperarSinLecturas(sol);
  });

  it("el listado sí funciona en la misma sesión, y tras él obtenerMensaje sigue en no_disponible sin pedir nada", async () => {
    const url = sol.urlPara("ok");
    const buzon = sol.buzon(url);
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
    const c = credencial();
    const { pagina, e } = await conSesion(portal, c, async () => {
      const pagina = await portal.listarMensajes(c, { cursor: null, limite: 200 });
      const leido = pagina.mensajes.find((m) => m.leidoEnSunat)!;
      return { pagina, e: await errorDe(portal.obtenerMensaje(c, leido.idSunat, topes)) };
    });
    expect(pagina.mensajes).toHaveLength(25);
    expect(pagina.mensajes.filter((m) => !m.leidoEnSunat).map((m) => m.idSunat)).toEqual(buzon.noLeidos());
    expect((e as ErrorPortalSol).detalle).toBe("no_disponible");
    expect(sol.contadores.marcadosLeido).toEqual([]);
    esperarSinLecturas(sol);
  });
});

describe("inventario del visor al fallar su navegación (T13, diagnóstico)", () => {
  it("visor colgado: timeout y un evento `inventario` (causa visor) del frame del visor con sus bandejas y su paginación", async () => {
    const eventos: EventoDiagnosticoSol[] = [];
    const url = sol.urlPara("visor_colgado");
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, diagnostico: (ev) => eventos.push(ev) });
    const c = credencial();
    const e = await conSesion(portal, c, () => errorDe(portal.listarMensajes(c, { cursor: null, limite: 200 })));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    const inv = eventos.filter((ev) => ev.tipo === "inventario" && ev.causa === "visor");
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ frame: "otro", iframe: "iframeApplication", lectura: "ok" });
    // Como SOL real (T13): los botones de paginación no tienen texto (largo 0) y las bandejas son enlaces.
    const elementos = inv[0]!.elementos ?? [];
    const sinTexto = elementos.filter((el) => el.etiqueta === "button" && el.texto !== undefined && "largo" in el.texto && el.texto.largo === 0);
    expect(sinTexto).toHaveLength(2);
    expect(elementos.filter((el) => el.etiqueta === "a").length).toBeGreaterThanOrEqual(2);
    esperarSinLecturas(sol);
  });

  it("sin diagnóstico no se toma inventario (y el error es el mismo)", async () => {
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: sol.urlPara("visor_colgado") });
    const c = credencial();
    const e = await conSesion(portal, c, () => errorDe(portal.listarMensajes(c, { cursor: null, limite: 200 })));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
  });
});
