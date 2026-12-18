// 046 · T14-1 · «Abrir» en un buzón con más páginas que `maxPaginasPortal`: antes de abrir se recorren TODAS las páginas de
// las dos bandejas (R2-H2). Si una bandeja pasa del tope, el recorrido no puede terminar: `ErrorPortalSol(
// "buzon_demasiado_grande")`, clase `portal` (008 no reintenta: ningún login más), nada se lee y la sesión se cierra.
import { ErrorSunat, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { MAX_PAGINAS_PORTAL_SOL } from "./sol-portal.playwright.js";
import { OP_BUZON, conSesion, crearPortal, esperarSinLecturas, esperarVisorLimpio, topes } from "../test/portal-buzon.js";
import { CRED_CANARIO, crearEntorno, crearSolFalso, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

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
  const portal = crearPortal(ent.pool, { ...OP_BUZON, msTotalCaptura: 120_000, urlInicio: url, ...op });
  return { portal, buzon: sol.buzon(url), cred: () => ({ ...CRED_CANARIO }) };
}

describe("T14-1 · bandeja con más páginas que el tope", () => {
  it(`más de ${MAX_PAGINAS_PORTAL_SOL} × 25 notificaciones (tope por omisión): buzon_demasiado_grande, sin reintento ni lectura`, async () => {
    const { portal, buzon, cred } = preparar({ buzon: { notificaciones: MAX_PAGINAS_PORTAL_SOL * 25 + 10 } });
    const c = cred();
    const objetivo = buzon.mensajes(2).find((m) => m.leido)!;
    const noLeidos = buzon.noLeidos(2);
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, objetivo.codMensaje, topes)));
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("buzon_demasiado_grande");
    expect(clasificarError(e)).toEqual({ clase: "portal", motivo: "portal_cambio" });
    // Clase `portal`: 008 termina en el primer intento (no hay reintento que sume otro login en SOL).
    // Se recorrió hasta el tope (nunca más allá) y no se abrió nada.
    const paginas = sol.contadores.listados.filter((l) => l.tipoMsj === 2).map((l) => l.page);
    expect(Math.max(...paginas)).toBe(MAX_PAGINAS_PORTAL_SOL);
    expect(sol.contadores.porMensaje).toEqual({});
    esperarSinLecturas(sol);
    expect(buzon.noLeidos(2)).toEqual(noLeidos);
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
  }, 180_000);

  it("en el borde (la bandeja cabe justo en el tope) se abre; con una fila más, no", async () => {
    const op = { maxPaginasPortal: 3 };
    const justo = preparar({ buzon: { notificaciones: 30, tamanoPagina: 10 } }, op);
    const c1 = justo.cred();
    const leido = justo.buzon.mensajes(2).find((m) => m.leido)!;
    const m = await conSesion(justo.portal, c1, () => justo.portal.obtenerMensaje(c1, leido.codMensaje, topes));
    expect(m.idSunat).toBe(leido.codMensaje);
    expect(m.marcaLeido).toBe(false);

    await sol.cerrar();
    sol = await crearSolFalso();
    const grande = preparar({ buzon: { notificaciones: 31, tamanoPagina: 10 } }, op);
    const c2 = grande.cred();
    const objetivo = grande.buzon.mensajes(2).find((x) => x.leido)!;
    const e = await conSesion(grande.portal, c2, () => errorDe(grande.portal.obtenerMensaje(c2, objetivo.codMensaje, topes)));
    expect(e).toBeInstanceOf(ErrorSunat);
    expect((e as ErrorPortalSol).detalle).toBe("buzon_demasiado_grande");
    esperarSinLecturas(sol);
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
  }, 120_000);
});
