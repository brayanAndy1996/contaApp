// 045 · T3 · Secretos (CA-7): canarios en RUC, usuario y clave no aparecen en message, stack, JSON del error ni en lo que el
// adaptador escriba a consola; con DEBUG de Playwright activo el adaptador se niega a arrancar; sin capturas ni trazas.
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PoolNavegador } from "./navegador.js";
import { abrirSesionSol } from "./sesion.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import {
  CANARIOS,
  CRED_CANARIO,
  crearEntorno,
  crearSolFalso,
  errorDe,
  espiarSalidas,
  listarArtefactos,
  superficies,
  type Entorno,
  type Escenario,
  type SolFalso,
} from "../test/ayudas.js";

const OP = { msPorPaso: 700, msTotal: 8000 };
const CANARIO = /CANARIO/i; // los tres canarios lo contienen: atrapa también copias parciales o escapadas

describe("DEBUG de Playwright (CA-7)", () => {
  const previo = process.env.DEBUG;
  afterEach(() => {
    if (previo === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = previo;
  });
  const opPool = { maxContextos: 1, reciclarCada: 5 };

  it.each(["pw:api", "pw:browser", "pw:api,pw:protocol", "express:*,pw:browser*", "pw:*"])(
    "DEBUG=%s: construir PoolNavegador o PlaywrightSolAuth lanza",
    async (valor) => {
      const pool = new PoolNavegador(opPool); // sin DEBUG, perezoso: no lanza nada
      try {
        process.env.DEBUG = valor;
        expect(() => new PoolNavegador(opPool)).toThrow();
        expect(() => new PlaywrightSolAuth(pool)).toThrow();
        expect(() => new PlaywrightSolAuth(pool, { msPorPaso: 500, msTotal: 2000 })).toThrow();
      } finally {
        delete process.env.DEBUG;
        await pool.cerrar();
      }
    },
  );

  it.each([undefined, "", "otro:modulo", "app:*"])("DEBUG=%j (sin logs de Playwright): se puede construir", async (valor) => {
    if (valor === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = valor;
    const pool = new PoolNavegador(opPool);
    try {
      expect(() => new PlaywrightSolAuth(pool)).not.toThrow();
    } finally {
      await pool.cerrar();
    }
  });
});

describe("canarios en RUC, usuario y clave (CA-7)", () => {
  let ent: Entorno;
  let sol: SolFalso;
  beforeAll(() => {
    ent = crearEntorno({ maxContextos: 2 });
  });
  afterAll(async () => {
    await ent.cerrar();
  });
  beforeEach(async () => {
    sol = await crearSolFalso({ retrasoMs: 2000 });
  });
  afterEach(async () => {
    await sol.cerrar();
    expect(ent.contextosAbiertos()).toBe(0);
  });

  // `desconocida` y `retorno_colgado` repiten los canarios en título, texto y URL de la página (hostil a propósito);
  // `login_cambiado` hace fallar a Playwright con el valor ya tecleado en su registro de llamadas.
  const ESCENARIOS: Escenario[] = [
    "ok",
    "clave_rechazada",
    "desconocida",
    "retorno_colgado",
    "captcha_tras_login",
    "captcha_clase",
    "mfa_obligatorio",
    "login_cambiado",
    "lento",
    "caido",
    "conexion_cortada",
    { intermedias: ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"] },
  ];

  it.each(ESCENARIOS.map((e) => [typeof e === "string" ? e : "intermedias", e] as const))(
    "%s: ni los errores ni la salida a consola dejan ver los canarios",
    async (_nombre, escenario) => {
      const espia = espiarSalidas();
      const vistos: string[] = [];
      let escrito = "";
      try {
        // 1) la sesión directa
        let sesion: Awaited<ReturnType<typeof abrirSesionSol>> | undefined;
        try {
          sesion = await abrirSesionSol(ent.pool, CRED_CANARIO, { ...OP, urlInicio: sol.urlPara(escenario) });
          vistos.push(JSON.stringify(sesion.pantallasVistas));
        } catch (e) {
          vistos.push(...superficies(e));
        } finally {
          await sesion?.cerrar();
        }
        // 2) el adaptador del puerto
        const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: sol.urlPara(escenario) });
        const e2 = await errorDe(auth.verificar(CRED_CANARIO));
        if (e2 !== undefined) vistos.push(...superficies(e2));
      } finally {
        escrito = espia.texto();
        espia.restaurar();
      }
      for (const [i, texto] of vistos.entries()) expect(CANARIO.exec(texto)?.[0] ?? null, `superficie ${i}`).toBeNull();
      expect(CANARIO.exec(escrito)?.[0] ?? null, "lo escrito a consola/stdout/stderr").toBeNull();
      // los canarios sí llegaron al formulario del SOL falso (la prueba no es vacía)
      expect(sol.contadores.ultimoLogin === null || sol.contadores.ultimoLogin.clave === CANARIOS.clave).toBe(true);
    },
  );

  it("un error de clave rechazada no repite lo tecleado ni en su causa", async () => {
    const e = await errorDe(abrirSesionSol(ent.pool, CRED_CANARIO, { ...OP, urlInicio: sol.urlPara("clave_rechazada") }));
    expect(e).toBeInstanceOf(Error);
    expect((e as { cause?: unknown }).cause).toBeUndefined();
    for (const [i, t] of superficies(e).entries()) expect(CANARIO.test(t), `superficie ${i}`).toBe(false);
  });

  it("no se generan archivos de captura, traza ni video (ni en el directorio temporal ni en el del paquete)", async () => {
    const antes = new Set([...listarArtefactos(tmpdir()), ...listarArtefactos(process.cwd())]);
    for (const escenario of ["ok", "clave_rechazada", "desconocida", "captcha_tras_login"] as const) {
      const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: sol.urlPara(escenario) });
      await errorDe(auth.verificar(CRED_CANARIO));
    }
    const despues = [...listarArtefactos(tmpdir()), ...listarArtefactos(process.cwd())];
    expect(despues.filter((a) => !antes.has(a))).toEqual([]);
  });
});
