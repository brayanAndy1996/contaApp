// 075 · T3 (rojo) · Apertura autorizada (D-1): con `lecturaCompleta: true` el adaptador abre también los no leídos y
// devuelve `marcaLeido: true`; sin la opción todo sigue como en 046 (CA-6). Varias aperturas caben en UNA sesión SOL
// (CA-4, D-4). Chromium real + SOL falso, que marca leído cualquier detalle, `gendoc` o `bajarArchivo` que le llegue.
import { ErrorDatos, type CredencialSol, type MensajeSol, type PaginaMensajesSol, type SolPortal } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import * as paquete from "./index.js";
import { OP_BUZON, conSesion, crearPortal, credencial, esperarVisorLimpio, topes, type PortalBuzon } from "../test/portal-buzon.js";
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
  await sol.cerrar();
  esperarVisorLimpio(sol);
  expect(ent.contextosAbiertos()).toBe(0);
  expect(ent.paginasAbiertas()).toBe(0);
});

// Opciones en variables (no literales en la llamada): compilan antes de que el puerto declare `lecturaCompleta`.
const autorizada = { ...topes, lecturaCompleta: true as const };
const listadoAutorizado = { cursor: null, limite: 200, lecturaCompleta: true as const };

/** 30 notificaciones (dos páginas de 25); no leídas las posiciones 0, 3, 5 y 27. */
const BUZON: OpcionesBuzon = { notificaciones: 30, noLeidos: [0, 3, 5, 27] };

function preparar(buzonOp: OpcionesBuzon = BUZON) {
  const url = sol.urlPara({ buzon: buzonOp });
  const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url });
  return { portal, buzon: sol.buzon(url), c: credencial() };
}

const soloUnaLectura = { detalle: 1, gendoc: 1, bajarArchivo: 0 };

describe("sin la opción, un no leído sigue sin abrirse (CA-6)", () => {
  it.each([
    ["sin la clave", {}],
    ["lecturaCompleta undefined", { lecturaCompleta: undefined }],
    ["lecturaCompleta false", { lecturaCompleta: false }],
    ["lecturaCompleta \"true\" (texto)", { lecturaCompleta: "true" }],
    ["lecturaCompleta 1", { lecturaCompleta: 1 }],
  ] as const)("%s: no_leido, sin ninguna lectura y marcadosLeido 0", async (_n, extra) => {
    const { portal, buzon, c } = preparar();
    const noLeido = buzon.noLeidos(2)[0]!;
    const op = { ...topes, ...extra } as typeof topes;
    const e = await conSesion(portal, c, () => errorDe(portal.obtenerMensaje(c, noLeido, op)));
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(sol.contadores).toMatchObject({ lecturas: 0, marcadosLeido: [] });
  });

  it("la autorización de un listado o de una apertura anterior no se hereda en la llamada siguiente", async () => {
    const { portal, buzon, c } = preparar();
    const [primero, segundo] = buzon.noLeidos(2);
    const e = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, listadoAutorizado);
      await portal.obtenerMensaje(c, primero!, autorizada);
      return errorDe(portal.obtenerMensaje(c, segundo!, topes));
    });
    expect((e as ErrorPortalSol).detalle).toBe("no_leido");
    expect(sol.contadores.marcadosLeido).toEqual([primero]);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([primero]);
  });

  it("listar con la opción no abre ni marca nada", async () => {
    const { portal, buzon, c } = preparar();
    const antes = buzon.noLeidos(2);
    await conSesion(portal, c, () => portal.listarMensajes(c, listadoAutorizado));
    expect(sol.contadores).toMatchObject({ lecturas: 0, marcadosLeido: [] });
    expect(buzon.noLeidos(2)).toEqual(antes);
  });
});

describe("con lecturaCompleta: true se abre el no leído (D-1, CA-4)", () => {
  it.each([
    ["con el listado previo en la misma sesión", true, 0],
    ["en una sesión nueva", false, 1],
    ["en la 2.ª página del visor", false, 3],
  ] as const)("%s: contenido, marcaLeido true, updateLeido aceptado y SOLO ese mensaje se lee", async (_n, listarAntes, i) => {
    const { portal, buzon, c } = preparar();
    const noLeidos = buzon.noLeidos(2);
    const cod = noLeidos[i]!;
    const m = await conSesion(portal, c, async () => {
      if (listarAntes) await portal.listarMensajes(c, listadoAutorizado);
      return portal.obtenerMensaje(c, cod, autorizada);
    });
    expect(m.idSunat).toBe(cod);
    expect(m.marcaLeido).toBe(true);
    expect(m.contenido.cuerpo).toContain(cod);
    // El SOL falso responde `updateLeido: true` al detalle que marca: con la opción no es alerta.
    expect(sol.contadores.marcadosLeido).toEqual([cod]);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([cod]);
    expect(sol.contadores.porMensaje[cod]).toEqual(soloUnaLectura);
    expect(sol.contadores).toMatchObject({ lecturas: 2, bajarArchivo: 0, postsVisor: 0 }); // detalle + gendoc
    expect(buzon.noLeidos(2)).toEqual(noLeidos.filter((x) => x !== cod));
  });

  it("un no leído de la bandeja de mensajes (tipoMsj 1) también se abre", async () => {
    const { portal, buzon, c } = preparar({ notificaciones: 25, mensajes: 5, mensajesNoLeidos: [1] });
    const cod = buzon.noLeidos(1)[0]!;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, cod, autorizada));
    expect(m.marcaLeido).toBe(true);
    expect(sol.contadores.marcadosLeido).toEqual([cod]);
  });

  it("uno que ya estaba leído: marcaLeido false y nada cambia en SOL", async () => {
    const { portal, buzon, c } = preparar();
    const leido = buzon.mensajes(2).find((m) => m.leido)!.codMensaje;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, leido, autorizada));
    expect(m.marcaLeido).toBe(false);
    expect(sol.contadores.marcadosLeido).toEqual([]);
  });

  it("listado como leído pero SUNAT responde updateLeido true: no es alerta y devuelve marcaLeido true", async () => {
    const { portal, buzon, c } = preparar({ ...BUZON, updateLeido: true });
    const leido = buzon.mensajes(2).find((m) => m.leido)!.codMensaje;
    const m = await conSesion(portal, c, () => portal.obtenerMensaje(c, leido, autorizada));
    expect(m.marcaLeido).toBe(true);
    expect(sol.contadores.porMensaje[leido]).toEqual(soloUnaLectura);
  });

  it("el permiso es de una lectura: el detalle automático del visor para otro mensaje sigue bloqueado", async () => {
    const { portal, buzon, c } = preparar();
    const cod = buzon.noLeidos(2)[1]!; // no es el primero de la lista (el que el visor pide solo)
    await conSesion(portal, c, async () => {
      await portal.obtenerMensaje(c, cod, autorizada);
      await portal.listarMensajes(c, listadoAutorizado);
    });
    expect(sol.contadores.marcadosLeido).toEqual([cod]);
    expect(Object.keys(sol.contadores.porMensaje)).toEqual([cod]);
    expect(sol.contadores.porMensaje[cod]).toEqual(soloUnaLectura);
  });

  it("la segunda apertura del mismo código en la sesión: ErrorDatos y ninguna lectura más", async () => {
    const { portal, buzon, c } = preparar();
    const cod = buzon.noLeidos(2)[0]!;
    const e = await conSesion(portal, c, async () => {
      await portal.obtenerMensaje(c, cod, autorizada);
      return errorDe(portal.obtenerMensaje(c, cod, autorizada));
    });
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(sol.contadores.porMensaje[cod]).toEqual(soloUnaLectura);
  });
});

describe("varias aperturas en una sesión (D-4: un ingreso y un «Salir»)", () => {
  it("listarMensajes + 3 obtenerMensaje con la misma credencial: sesionesCreadas 1", async () => {
    const { portal, buzon, c } = preparar();
    const elegidos = buzon.noLeidos(2).slice(0, 3);
    const abiertos = await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, listadoAutorizado);
      const r: MensajeSol[] = [];
      for (const cod of elegidos) r.push(await portal.obtenerMensaje(c, cod, autorizada));
      return r;
    });
    expect(abiertos.map((m) => m.idSunat)).toEqual(elegidos);
    expect(abiertos.map((m) => m.marcaLeido)).toEqual([true, true, true]);
    expect(sol.contadores.marcadosLeido).toEqual(elegidos);
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 1, postLogin: 1, postSalida: 1, sesionesAbiertas: 0 });
  });

  it("tras un no_leido y un ErrorDatos la sesión sigue viva y abre el siguiente sin otro ingreso", async () => {
    const { portal, buzon, c } = preparar();
    const [a, b, d] = buzon.noLeidos(2);
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, listadoAutorizado);
      expect(((await errorDe(portal.obtenerMensaje(c, a!, topes))) as ErrorPortalSol).detalle).toBe("no_leido");
      expect((await portal.obtenerMensaje(c, b!, autorizada)).marcaLeido).toBe(true);
      expect(await errorDe(portal.obtenerMensaje(c, "7999999", autorizada))).toBeInstanceOf(ErrorDatos);
      expect((await portal.obtenerMensaje(c, d!, autorizada)).marcaLeido).toBe(true);
    });
    expect(sol.contadores.marcadosLeido).toEqual([b, d]);
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 1, postLogin: 1, postSalida: 1 });
  });
});

describe("`SolPortalSoloAutorizados` sobre el adaptador real (D-2)", () => {
  type Envoltorio = SolPortal & { cerrarSesion(c: CredencialSol): Promise<void> };
  function envolver(real: PortalBuzon): Envoltorio {
    const Clase = (paquete as unknown as Record<string, unknown>)["SolPortalSoloAutorizados"];
    if (typeof Clase !== "function") throw new Error("SolPortalSoloAutorizados no está exportado por src/index.ts (075 T8)");
    return new (Clase as new (real: SolPortal) => Envoltorio)(real);
  }

  it("sin la opción: no_disponible sin ingresar a SOL; con ella: lista y abre en una sola sesión y «Salir»", async () => {
    const { portal: real, buzon, c } = preparar();
    const puerta = envolver(real);
    const cod = buzon.noLeidos(2)[0]!;
    const e = await errorDe(puerta.listarMensajes(c, { cursor: null, limite: 200 }));
    expect((e as ErrorPortalSol).detalle).toBe("no_disponible");
    expect(sol.contadores).toMatchObject({ postLogin: 0, sesionesCreadas: 0 });

    let pagina: PaginaMensajesSol | undefined;
    try {
      pagina = await puerta.listarMensajes(c, listadoAutorizado);
      expect((await puerta.obtenerMensaje(c, cod, autorizada)).marcaLeido).toBe(true);
    } finally {
      await puerta.cerrarSesion(c);
    }
    expect(pagina.mensajes).toHaveLength(30);
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 1, postSalida: 1, sesionesAbiertas: 0 });
  });
});
