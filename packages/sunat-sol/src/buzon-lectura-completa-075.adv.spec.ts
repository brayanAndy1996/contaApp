// 075 · T13 · ronda adversarial del adaptador (D-1, D-2; CA-6). Chromium real + SOL falso (marca leído cualquier detalle que le llegue).
// Ataques: la autorización `lecturaCompleta` heredada del prototipo (contaminación de prototipo en otra dependencia del worker),
// opciones con getter que cambia entre la puerta y el real, y la opción «pegada» de una llamada a la siguiente.
import type { CredencialSol, SolPortal } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { SolPortalSoloAutorizados } from "./no-disponible.js";
import { OP_BUZON, conSesion, crearPortal, credencial, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import { crearEntorno, crearSolFalso, errorDe, type Entorno, type OpcionesBuzon, type SolFalso } from "../test/ayudas.js";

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
  delete (Object.prototype as Record<string, unknown>)["lecturaCompleta"];
  await sol.cerrar();
  esperarVisorLimpio(sol);
  expect(ent.contextosAbiertos()).toBe(0);
});

const BUZON: OpcionesBuzon = { notificaciones: 30, noLeidos: [0, 3, 5, 27] };

function preparar() {
  const url = sol.urlPara({ buzon: BUZON });
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
  return { portal, buzon: sol.buzon(url), c: credencial() };
}

/** Contaminación de prototipo (no enumerable, para no romper Playwright): `({}).lecturaCompleta === true`. */
function contaminar(): void {
  Object.defineProperty(Object.prototype, "lecturaCompleta", { value: true, configurable: true, writable: true, enumerable: false });
}

describe("075 ADV · la autorización debe ser propia de las opciones de ESA llamada", () => {
  // DEFECTO (baja): `opciones.lecturaCompleta === true` lee propiedades heredadas. Con `Object.prototype` contaminado por
  // cualquier otra vía del worker (merge/parse vulnerable), TODA llamada sin la opción abre y marca leídos los no leídos de
  // cualquier cliente no autorizado. Nivel A: la guarda debería exigir propiedad propia (`Object.hasOwn`).
  it("adaptador real: con Object.prototype.lecturaCompleta = true, un no leído SIN la opción sigue en no_leido y marcadosLeido 0", async () => {
    const { portal, buzon, c } = preparar();
    const noLeido = buzon.noLeidos(2)[0]!;
    let e: unknown;
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      contaminar();
      try {
        e = await errorDe(portal.obtenerMensaje(c, noLeido, { ...topes }));
      } finally {
        delete (Object.prototype as Record<string, unknown>)["lecturaCompleta"];
      }
    });
    expect(sol.contadores.marcadosLeido).toEqual([]);
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
  });

  it("la opción vale para una sola llamada: tras abrir uno autorizado, el siguiente no leído sin la opción es no_leido", async () => {
    const { portal, buzon, c } = preparar();
    const [a, b] = buzon.noLeidos(2);
    let e: unknown;
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200, lecturaCompleta: true });
      expect((await portal.obtenerMensaje(c, a!, { ...topes, lecturaCompleta: true })).marcaLeido).toBe(true);
      e = await errorDe(portal.obtenerMensaje(c, b!, { ...topes }));
    });
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(sol.contadores.marcadosLeido).toEqual([a]);
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 1, postSalida: 1 });
  });
});

describe("075 ADV · SolPortalSoloAutorizados (puerta P-2) sin navegador", () => {
  const cred: CredencialSol = { ruc: "20999999991", usuarioSol: "USU", claveSol: "clave-075-adv" };
  function realEspia() {
    const llamadas: unknown[] = [];
    const real: SolPortal = {
      listarMensajes: async (_c, o) => {
        llamadas.push(o);
        return { mensajes: [], siguiente: null };
      },
      obtenerMensaje: async (_c, id, o) => {
        llamadas.push(o);
        return { idSunat: id, contenido: { formato: "texto", cuerpo: "x" }, adjuntos: [], marcaLeido: true };
      },
      obtenerDeclaraciones621: async () => [],
    };
    return { real, llamadas };
  }

  // DEFECTO (baja): igual que arriba, la puerta de producción deja pasar al real a un cliente NO autorizado si la opción llega
  // heredada; el listado de los no autorizados debía seguir cerrado sin SOL_PUERTA_BUZON (P-2).
  it("con Object.prototype contaminado, listar y abrir sin la opción propia siguen en no_disponible sin llegar al real", async () => {
    const { real, llamadas } = realEspia();
    const puerta = new SolPortalSoloAutorizados(real);
    contaminar();
    let e1: unknown;
    let e2: unknown;
    try {
      e1 = await errorDe(puerta.listarMensajes(cred, { cursor: null, limite: 10 }));
      e2 = await errorDe(puerta.obtenerMensaje(cred, "7000001", { ...topes }));
    } finally {
      delete (Object.prototype as Record<string, unknown>)["lecturaCompleta"];
    }
    expect(llamadas).toEqual([]);
    expect((e1 as ErrorPortalSol).detalle).toBe("no_disponible");
    expect((e2 as ErrorPortalSol).detalle).toBe("no_disponible");
  });
});
