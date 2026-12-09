// 046 · T2 (rojo) · Cursor opaco del listado (CA-4, plan «Cursor con solapamiento»). El worker guarda el cursor en BD y
// la captura siguiente puede ser otro trabajo con otra sesión: el cursor debe valer entre sesiones y continuar sin huecos ni
// duplicados. Un cursor que el adaptador no emitió se rechaza sin tocar nada en SUNAT.
import { ErrorSunat, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OP_BUZON, codigos, conSesion, crearPortal, esperarSinLecturas, esperarVisorLimpio } from "../test/portal-buzon.js";
import { CANARIOS, CRED_CANARIO, crearEntorno, crearSolFalso, errorDe, superficies, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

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

function preparar(escenario: Escenario, op: Parameters<typeof crearPortal>[1] = {}) {
  const url = sol.urlPara(escenario);
  return { portal: crearPortal(ent.pool, { ...OP_BUZON, urlInicio: url, ...op }), buzon: sol.buzon(url) };
}

describe("forma del cursor", () => {
  it("es una cadena opaca y corta que no lleva RUC, usuario ni clave", async () => {
    const { portal } = preparar("buzon_450");
    const cred = { ...CRED_CANARIO };
    const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor: null, limite: 100 }));
    expect(typeof p.siguiente).toBe("string");
    const cursor = p.siguiente as string;
    expect(cursor.length).toBeGreaterThan(0);
    expect(cursor.length).toBeLessThanOrEqual(256);
    for (const secreto of [CANARIOS.ruc, CANARIOS.usuario, CANARIOS.clave]) expect(cursor).not.toContain(secreto);
    expect(cursor).not.toMatch(/CANARIO/i);
    esperarSinLecturas(sol);
  }, 60_000);
});

describe("continuar entre sesiones, como las capturas sucesivas del worker", () => {
  it("cada llamada en una sesión nueva, con el cursor de la anterior: 450 sin huecos ni duplicados", async () => {
    const { portal, buzon } = preparar("buzon_450");
    const vistos: string[] = [];
    let cursor: string | null = null;
    let sesiones = 0;
    do {
      const cred = { ...CRED_CANARIO }; // un trabajo nuevo: credencial nueva, sesión nueva
      const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor, limite: 100 }));
      sesiones += 1;
      vistos.push(...codigos(p.mensajes));
      cursor = p.siguiente;
    } while (cursor !== null && sesiones < 20);
    expect(vistos).toEqual(buzon.mensajes(1).map((m) => m.codMensaje));
    expect(sol.contadores).toMatchObject({ sesionesCreadas: sesiones, postSalida: sesiones, sesionesAbiertas: 0 });
    esperarSinLecturas(sol);
  }, 180_000);

  it("continúa por las dos bandejas: el cursor recuerda en cuál va", async () => {
    const { portal, buzon } = preparar({ buzon: { notificaciones: 25, mensajes: 30, mensajesNoLeidos: [0] } });
    const vistos: string[] = [];
    let cursor: string | null = null;
    let llamadas = 0;
    do {
      const cred = { ...CRED_CANARIO };
      const p = await conSesion(portal, cred, () => portal.listarMensajes(cred, { cursor, limite: 10 }));
      llamadas += 1;
      expect(p.mensajes.length).toBeLessThanOrEqual(10);
      vistos.push(...codigos(p.mensajes));
      cursor = p.siguiente;
    } while (cursor !== null && llamadas < 20);
    expect(new Set(vistos).size).toBe(vistos.length); // sin duplicados
    expect(new Set(vistos)).toEqual(new Set([...buzon.mensajes(1), ...buzon.mensajes(2)].map((m) => m.codMensaje)));
    esperarSinLecturas(sol);
  }, 180_000);

  it("el mismo cursor dos veces da lo mismo (no guarda estado en el adaptador)", async () => {
    const { portal } = preparar("buzon_450");
    const c0 = { ...CRED_CANARIO };
    const primera = await conSesion(portal, c0, () => portal.listarMensajes(c0, { cursor: null, limite: 100 }));
    const cursor = primera.siguiente;
    expect(cursor).not.toBeNull();
    const c1 = { ...CRED_CANARIO };
    const a = await conSesion(portal, c1, () => portal.listarMensajes(c1, { cursor, limite: 100 }));
    const c2 = { ...CRED_CANARIO };
    const b = await conSesion(portal, c2, () => portal.listarMensajes(c2, { cursor, limite: 100 }));
    expect(codigos(a.mensajes)).toEqual(codigos(b.mensajes));
    expect(a.siguiente).toBe(b.siguiente);
    expect(codigos(a.mensajes).some((c) => codigos(primera.mensajes).includes(c))).toBe(false); // el solapamiento se descarta
    esperarSinLecturas(sol);
  }, 120_000);
});

describe("cursor que el adaptador no emitió", () => {
  const BASURA = [
    "relleno",
    "x",
    "null",
    "undefined",
    "__proto__",
    '{"page":1}',
    "../../etc/passwd",
    "%00",
    "A".repeat(64),
    "x".repeat(10_000),
    'eyJwYWdlIjoxfQ=="><script>1</script>',
  ];

  it.each(BASURA.map((c) => [c.length > 40 ? `${c.slice(0, 12)}… (${c.length} caracteres)` : c, c] as const))(
    "%j: se rechaza sin reintento, sin leer nada y sin repetirlo en el error",
    async (_nombre, basura) => {
      const { portal } = preparar("ok");
      const cred = { ...CRED_CANARIO };
      const e = await conSesion(portal, cred, () => errorDe(portal.listarMensajes(cred, { cursor: basura, limite: 200 })));
      expect(e).toBeInstanceOf(ErrorSunat);
      expect(clasificarError(e).clase).not.toBe("transitorio");
      if (basura.length >= 8) for (const [i, t] of superficies(e).entries()) expect(t.includes(basura), `superficie ${i}`).toBe(false);
      esperarSinLecturas(sol);
    },
  );
});
