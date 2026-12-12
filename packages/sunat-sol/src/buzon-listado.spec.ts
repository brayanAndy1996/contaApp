// 046 · T2 (rojo) · `PlaywrightSolPortal.listarMensajes` (CA-2, CA-3, CA-4, CA-5 del lado del portal). Chromium real contra
// el SOL falso del buzón (`test/sol-falso/FORMAS.md` § «Buzón»). Se prueba el contrato público del puerto: la lista sale del
// JSON del visor (nunca del DOM), de la más reciente a la más antigua, sin leer ningún mensaje.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import {
  OP_BUZON,
  capturaCompleta,
  codigos,
  conSesion,
  credencial,
  crearPortal,
  esperarSinLecturas,
  esperarVisorLimpio,
  ISO_CON_ZONA,
} from "../test/portal-buzon.js";
import { crearEntorno, crearSolFalso, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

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

/** Portal y datos del buzón de UN mismo escenario (cada `urlPara` crea un buzón propio: hay que reutilizar la URL). */
function preparar(escenario: Escenario, op: Parameters<typeof crearPortal>[1] = {}) {
  const url = sol.urlPara(escenario);
  return { portal: crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, ...op }), buzon: sol.buzon(url) };
}

describe("listado de una página (CA-2)", () => {
  it("devuelve los metadatos del JSON, del más reciente al más antiguo, sin nada del DOM", async () => {
    const { portal, buzon } = preparar("ok");
    const cred = credencial();
    const pagina = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    const esperados = buzon.mensajes(2);
    expect(pagina.siguiente).toBeNull();
    expect(pagina.mensajes).toHaveLength(25);
    expect(codigos(pagina.mensajes)).toEqual(esperados.map((m) => m.codMensaje));
    for (const [i, m] of pagina.mensajes.entries()) {
      const e = esperados[i]!;
      expect(m).toEqual({
        idSunat: e.codMensaje,
        asunto: e.asunto,
        remitente: e.remitente,
        fecha: buzon.fechaIso(e),
        codigoTipo: null, // P-4: sin mapear los códigos reales
        leidoEnSunat: e.leido,
        adjuntos: [], // el listado no trae los nombres: vienen con el detalle (P-1), que no se pide
        adjuntosDeclarados: e.adjuntos.length, // T14-2: `cantidadArchAdj`, sin nombres
      });
      expect(m.fecha).toMatch(ISO_CON_ZONA);
      expect(m.fecha.endsWith("-05:00")).toBe(true);
    }
    // el falso pone en el DOM códigos y asuntos distintos: no deben aparecer
    expect(JSON.stringify(pagina)).not.toMatch(/DOM-|no es el del JSON/);
    // más reciente primero
    const ms = pagina.mensajes.map((m) => Date.parse(m.fecha));
    expect(ms).toEqual([...ms].sort((a, b) => b - a));
    esperarSinLecturas(sol);
  });

  it("el indicador de leído sale del JSON: los no leídos (incluido el primero de la lista) quedan no leídos", async () => {
    const { portal, buzon } = preparar("ok");
    const cred = credencial();
    const antes = buzon.noLeidos();
    const pagina = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect(codigos(pagina.mensajes.filter((m) => !m.leidoEnSunat))).toEqual(antes);
    expect(pagina.mensajes[0]!.leidoEnSunat).toBe(false);
    expect(buzon.noLeidos()).toEqual(antes);
    esperarSinLecturas(sol);
  });

  it("buzón vacío: página vacía y siguiente = null", async () => {
    const { portal } = preparar("buzon_vacio");
    const cred = credencial();
    const pagina = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect(pagina).toEqual({ mensajes: [], siguiente: null });
    esperarSinLecturas(sol);
  });

  it("un buzón sin el indicador de leído da ErrorPortalSol(formato): no se inventa `false`", async () => {
    const { portal } = preparar("buzon_sin_leido");
    const cred = credencial();
    const e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: null, limite: 200 })));
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect((e as ErrorPortalSol).detalle).toBe("formato");
    esperarSinLecturas(sol);
  });

  it("hay una fila por mensaje de las dos bandejas (notificaciones y mensajes), cada una en su orden", async () => {
    const escenario: Escenario = { buzon: { notificaciones: 25, mensajes: 5, mensajesNoLeidos: [1] } };
    const { portal, buzon } = preparar(escenario);
    const cred = credencial();
    const { mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred));
    const b = buzon;
    const esperados = [...b.mensajes(2), ...b.mensajes(1)];
    expect(new Set(codigos(mensajes))).toEqual(new Set(esperados.map((m) => m.codMensaje)));
    expect(codigos(mensajes)).toHaveLength(30); // sin duplicados
    for (const tipo of [1, 2] as const) {
      const propios = codigos(mensajes).filter((c) => (tipo === 2 ? c.startsWith("7") : c.startsWith("8")));
      expect(propios).toEqual(b.mensajes(tipo).map((m) => m.codMensaje));
    }
    const noLeidos = new Set(mensajes.filter((m) => !m.leidoEnSunat).map((m) => m.idSunat));
    expect(noLeidos).toEqual(new Set([...b.noLeidos(2), ...b.noLeidos(1)]));
    expect(sol.contadores.listados.some((l) => l.tipoMsj === 1)).toBe(true);
    esperarSinLecturas(sol);
  });
});

describe("idempotencia del lado del portal (CA-5)", () => {
  it("repetir la captura da el mismo conjunto; solo cambia el leído en SUNAT", async () => {
    const { portal, buzon } = preparar("ok");
    const c1 = credencial();
    const primera = await conSesion(portal, c1, () => capturaCompleta(portal, c1));
    const noLeido = buzon.noLeidos()[0]!;
    buzon.fijarLeido(noLeido, true); // alguien lo leyó en SOL entre las dos capturas
    const c2 = credencial();
    const segunda = await conSesion(portal, c2, () => capturaCompleta(portal, c2));
    expect(codigos(segunda.mensajes)).toEqual(codigos(primera.mensajes));
    const cambios = segunda.mensajes.filter((m, i) => JSON.stringify(m) !== JSON.stringify(primera.mensajes[i]));
    expect(cambios.map((m) => m.idSunat)).toEqual([noLeido]);
    expect(cambios[0]!.leidoEnSunat).toBe(true);
    esperarSinLecturas(sol);
  });

  it("el mismo codMensaje no sale dos veces en una llamada aunque el visor lo repita", async () => {
    const { portal } = preparar("buzon_llegada_mitad");
    const cred = credencial();
    const { mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred));
    expect(new Set(codigos(mensajes)).size).toBe(mensajes.length);
  });
});

describe("paginación y tope (CA-4)", () => {
  it("con 450 mensajes, tres llamadas de ≤ 200 los dan todos, en orden, sin huecos ni duplicados", async () => {
    const { portal, buzon } = preparar("buzon_450");
    const cred = credencial();
    const { paginas, mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred, 200));
    expect(paginas.map((p) => p.mensajes.length)).toEqual([200, 200, 50]);
    expect(paginas.map((p) => p.siguiente === null)).toEqual([false, false, true]);
    expect(codigos(mensajes)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
    esperarSinLecturas(sol);
  }, 90_000);

  it("ninguna llamada devuelve más de 200, aunque se pida más", async () => {
    const { portal } = preparar("buzon_450");
    const cred = credencial();
    const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 1000 }));
    expect(p.mensajes.length).toBeLessThanOrEqual(200);
    expect(p.mensajes.length).toBeGreaterThan(0);
    expect(p.siguiente).not.toBeNull();
  }, 60_000);

  it("con un límite menor que la página del visor, cada llamada respeta el límite y el conjunto sale completo", async () => {
    const { portal, buzon } = preparar({ base: "buzon_450", buzon: { notificaciones: 100 } });
    const cred = credencial();
    const { paginas, mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred, 30));
    for (const p of paginas) expect(p.mensajes.length).toBeLessThanOrEqual(30);
    expect(codigos(mensajes)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
  }, 90_000);

  it("el tope de páginas del portal por llamada corta la lectura y la siguiente llamada continúa sin huecos", async () => {
    const { portal, buzon } = preparar("buzon_450", { maxPaginasPortal: 3 });
    const cred = credencial();
    const primera = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect(primera.mensajes.length).toBeLessThanOrEqual(3 * 25); // T13: 25 filas por página (SOL real)
    expect(primera.mensajes.length).toBeGreaterThan(0);
    expect(primera.siguiente).not.toBeNull();
    expect(sol.contadores.listados.filter((l) => l.tipoMsj === 2).length).toBeLessThanOrEqual(3);
    // la cadena completa (otra sesión, como las capturas sucesivas del worker) no deja huecos ni duplicados
    const c2 = credencial();
    const { mensajes } = await conSesion(portal, c2, () => capturaCompleta(portal, c2, 200, 80));
    expect(codigos(mensajes)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
  }, 120_000);

  it("una captura de 4 páginas del visor da todo en una llamada y pide cada página una vez", async () => {
    const { portal } = preparar({ buzon: { notificaciones: 40, tamanoPagina: 10 } });
    const cred = credencial();
    const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 200 }));
    expect(p.mensajes).toHaveLength(40);
    expect(p.siguiente).toBeNull();
    const paginas = sol.contadores.listados.filter((l) => l.tipoMsj === 2).map((l) => l.page);
    expect([...new Set(paginas)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(paginas.length).toBeLessThanOrEqual(5);
    esperarSinLecturas(sol);
  });

  it("mensajes que llegan entre dos páginas: ningún mensaje conocido se pierde ni se repite", async () => {
    const { portal, buzon } = preparar("buzon_llegada_mitad");
    const cred = credencial();
    const originales = buzon.mensajes(2).map((m) => m.codMensaje); // 60, antes de la llegada
    const { mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred, 200));
    const vistos = codigos(mensajes);
    expect(new Set(vistos).size).toBe(vistos.length);
    expect(vistos.filter((c) => originales.includes(c))).toEqual(originales); // todos, en su orden
    // la captura siguiente (cursor nulo) ya ve los 3 nuevos, al frente y sin leer
    const c2 = credencial();
    const { mensajes: despues } = await conSesion(portal, c2, () => capturaCompleta(portal, c2, 200));
    expect(codigos(despues)).toEqual(buzon.mensajes(2).map((m) => m.codMensaje));
    expect(despues).toHaveLength(63);
    esperarSinLecturas(sol);
  }, 60_000);

  it("mensajes que llegan con límite de una página: el solapamiento evita huecos y duplicados", async () => {
    const { portal, buzon } = preparar("buzon_llegada_mitad");
    const cred = credencial();
    const originales = buzon.mensajes(2).map((m) => m.codMensaje);
    const { mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred, 20, 40));
    const vistos = codigos(mensajes);
    expect(new Set(vistos).size).toBe(vistos.length);
    expect(vistos.filter((c) => originales.includes(c))).toEqual(originales);
    esperarSinLecturas(sol);
  }, 90_000);
});

describe("no marca nada como leído (CA-3, RF-126)", () => {
  it("10 capturas con paginación completa: 0 detalles, gendoc, bajarArchivo, alertas y POST del visor", async () => {
    const escenario: Escenario = { buzon: { notificaciones: 45, mensajes: 25, mensajesNoLeidos: [0] } };
    const { portal, buzon } = preparar(escenario);
    const b = buzon;
    const antes = [b.noLeidos(2), b.noLeidos(1)];
    expect(antes[0]![0]).toBe(b.mensajes(2)[0]!.codMensaje); // el primero de la lista es no leído
    for (let i = 0; i < 10; i++) {
      const cred = credencial();
      const { mensajes } = await conSesion(portal, cred, () => capturaCompleta(portal, cred));
      expect(mensajes).toHaveLength(70);
    }
    esperarSinLecturas(sol);
    expect([b.noLeidos(2), b.noLeidos(1)]).toEqual(antes);
    expect(sol.contadores).toMatchObject({ sesionesCreadas: 10, postLogin: 10, postSalida: 10, sesionesAbiertas: 0, clicIrBuzon: 0 });
    // solo pidió lo que la lista blanca permite
    expect(sol.contadores.listNotiMenPag).toBeGreaterThanOrEqual(10 * 3); // T13: 25 por página → 2 + 1 páginas por captura
  }, 240_000);
});
