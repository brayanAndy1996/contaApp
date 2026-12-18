// 045 · T3 · Pool de navegador (CA-8): contextos con tope, cierre siempre, reciclado, navegador que muere y 20 verificaciones
// seguidas. Usa Chromium real; solo la última parte usa el SOL falso.
import { ErrorCredencial } from "@contapp/sunat";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { PoolNavegador } from "./navegador.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, crearEntorno, crearSolFalso, dormir, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

let ent: Entorno;
afterEach(async () => {
  await ent?.cerrar();
});

/** Un trabajo que abre una página, la usa y mide cuántos contextos hay en ese instante. */
const trabajo =
  (ms: number, vistos?: { activos: number; max: number; contextosMax: number }) =>
  async (ctx: BrowserContext): Promise<string> => {
    if (vistos) {
      vistos.activos++;
      vistos.max = Math.max(vistos.max, vistos.activos);
    }
    try {
      const page = await ctx.newPage();
      await page.setContent("<p id=x>hola</p>");
      await dormir(ms);
      if (vistos) vistos.contextosMax = Math.max(vistos.contextosMax, ctx.browser()?.contexts().length ?? 0);
      return await page.locator("#x").innerText();
    } finally {
      if (vistos) vistos.activos--;
    }
  };

describe("PoolNavegador · contextos", () => {
  it("es perezoso: construirlo no lanza el navegador; el primer trabajo sí, y los siguientes lo reutilizan", async () => {
    ent = crearEntorno();
    expect(ent.lanzados()).toBe(0);
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(ent.lanzados()).toBe(1);
  });

  it("conContexto devuelve lo de fn y cierra el contexto y sus páginas al terminar", async () => {
    ent = crearEntorno();
    let dentro = -1;
    const r = await ent.pool.conContexto(async (ctx) => {
      await ctx.newPage();
      dentro = ent.contextosAbiertos();
      return 42;
    });
    expect(r).toBe(42);
    expect(dentro).toBe(1);
    expect(ent.contextosAbiertos()).toBe(0);
    expect(ent.paginasAbiertas()).toBe(0);
  });

  it("cierra el contexto aunque fn lance, y propaga el mismo error", async () => {
    ent = crearEntorno();
    const boom = new Error("boom");
    const e = await errorDe(
      ent.pool.conContexto(async (ctx) => {
        await ctx.newPage();
        throw boom;
      }),
    );
    expect(e).toBe(boom);
    expect(ent.contextosAbiertos()).toBe(0);
    expect(ent.paginasAbiertas()).toBe(0);
    // y el pool sigue sirviendo
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
  });

  it("nunca hay más contextos abiertos que maxContextos con 8 trabajos concurrentes (todos terminan)", async () => {
    ent = crearEntorno({ maxContextos: 2 });
    const vistos = { activos: 0, max: 0, contextosMax: 0 };
    const rs = await Promise.all(Array.from({ length: 8 }, () => ent.pool.conContexto(trabajo(120, vistos))));
    expect(rs).toEqual(Array(8).fill("hola"));
    expect(vistos.max).toBeLessThanOrEqual(2);
    expect(vistos.contextosMax).toBeLessThanOrEqual(2);
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("con maxContextos 1 los trabajos se atienden de uno en uno, en orden de llegada", async () => {
    ent = crearEntorno({ maxContextos: 1 });
    const orden: number[] = [];
    const vistos = { activos: 0, max: 0, contextosMax: 0 };
    await Promise.all(
      [0, 1, 2, 3].map((i) =>
        ent.pool.conContexto(async (ctx) => {
          orden.push(i);
          return trabajo(60, vistos)(ctx);
        }),
      ),
    );
    expect(orden).toEqual([0, 1, 2, 3]);
    expect(vistos.max).toBe(1);
  });

  it("un trabajo que falla libera su cupo: el que esperaba entra", async () => {
    ent = crearEntorno({ maxContextos: 1 });
    const falla = ent.pool.conContexto(async () => {
      await dormir(50);
      throw new Error("falla");
    });
    const espera = ent.pool.conContexto(trabajo(0));
    expect(await errorDe(falla)).toBeInstanceOf(Error);
    expect(await espera).toBe("hola");
  });
});

describe("PoolNavegador · reciclado y navegador que muere", () => {
  it("recicla el navegador tras reciclarCada trabajos: 7 trabajos con reciclarCada 3 lanzan 3 navegadores y cierran los viejos", async () => {
    ent = crearEntorno({ reciclarCada: 3 });
    for (let i = 0; i < 7; i++) expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(ent.lanzados()).toBe(3);
    expect(ent.navegadores[0].isConnected()).toBe(false);
    expect(ent.navegadores[1].isConnected()).toBe(false);
    expect(ent.navegadores[2].isConnected()).toBe(true);
  });

  it("reciclar no mata trabajos en curso: 4 concurrentes con reciclarCada 2 terminan bien", async () => {
    ent = crearEntorno({ maxContextos: 4, reciclarCada: 2 });
    const rs = await Promise.all(Array.from({ length: 4 }, () => ent.pool.conContexto(trabajo(200))));
    expect(rs).toEqual(Array(4).fill("hola"));
    expect(ent.contextosAbiertos()).toBe(0);
    // y los viejos acaban cerrados: solo queda vivo, como mucho, el último
    await dormir(100);
    expect(ent.navegadores.filter((b) => b.isConnected()).length).toBeLessThanOrEqual(1);
  });

  it("si el navegador muere (se cierra por fuera), el siguiente trabajo abre otro", async () => {
    ent = crearEntorno();
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(ent.lanzados()).toBe(1);
    await ent.navegadores[0].close();
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(ent.lanzados()).toBe(2);
    expect(ent.navegadores[1].isConnected()).toBe(true);
  });

  it("si muere en medio de un trabajo, ese trabajo falla sin colgarse, no deja nada abierto y el siguiente funciona", async () => {
    ent = crearEntorno();
    const t0 = Date.now();
    const e = await errorDe(
      ent.pool.conContexto(async (ctx) => {
        const page = await ctx.newPage();
        await page.setContent("<p>x</p>");
        setTimeout(() => void ent.navegadores[0].close(), 50);
        await dormir(300);
        await page.setContent("<p>y</p>"); // en un navegador muerto
      }),
    );
    expect(e).toBeInstanceOf(Error);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(ent.contextosAbiertos()).toBe(0);
    expect(await ent.pool.conContexto(trabajo(0))).toBe("hola");
    expect(ent.lanzados()).toBe(2);
  });

  it("si lanzar() falla, el trabajo falla, no consume cupo y el siguiente reintenta el lanzamiento", async () => {
    let intentos = 0;
    const reales: Browser[] = [];
    const pool = new PoolNavegador({
      maxContextos: 1,
      reciclarCada: 50,
      lanzar: async () => {
        if (++intentos === 1) throw new Error("no hay navegador");
        const b = await chromium.launch();
        reales.push(b);
        return b;
      },
    });
    try {
      expect(await errorDe(pool.conContexto(async () => 1))).toBeInstanceOf(Error);
      expect(await pool.conContexto(trabajo(0))).toBe("hola");
      expect(intentos).toBe(2);
    } finally {
      await pool.cerrar();
      for (const b of reales) await b.close().catch(() => undefined);
    }
  });

  it("cerrar() cierra el navegador (aun con un contexto abierto) y se puede repetir", async () => {
    ent = crearEntorno();
    let suelta!: () => void;
    const puerta = new Promise<void>((r) => (suelta = r));
    let abierto!: () => void;
    const dentro = new Promise<void>((r) => (abierto = r));
    const enCurso = ent.pool
      .conContexto(async (ctx) => {
        await ctx.newPage();
        abierto();
        await puerta;
      })
      .then(
        () => "ok",
        () => "fallo",
      );
    await dentro;
    await ent.pool.cerrar();
    expect(ent.navegadores[0].isConnected()).toBe(false);
    await ent.pool.cerrar(); // idempotente
    suelta();
    expect(["ok", "fallo"]).toContain(await enCurso); // se resuelve, no queda colgado
  });
});

describe("PoolNavegador · 20 verificaciones seguidas (CA-8)", () => {
  let sol: SolFalso;
  beforeEach(async () => {
    sol = await crearSolFalso({ retrasoMs: 2500 });
  });
  afterEach(async () => {
    await sol.cerrar();
  });

  // Intercala éxitos con fallos de todas las clases: clave, captcha, mfa, pantalla desconocida, lento, retorno colgado.
  const SECUENCIA: Escenario[] = Array.from({ length: 20 }, (_, i): Escenario => {
    if (i % 5 === 0 || i % 5 === 2) return i % 10 === 2 ? { intermedias: ["datos_contacto", "aviso_no_leidos"] } : "ok";
    if (i % 5 === 1) return "clave_rechazada";
    if (i % 5 === 4) return i % 10 === 4 ? "captcha_clase" : "mfa_obligatorio";
    return (["desconocida", "lento", "retorno_colgado", "login_cambiado"] as const)[Math.floor(i / 5)];
  });

  it("no deja contextos ni páginas abiertos, no lanza navegadores de más y cada éxito hace su «Salir»", async () => {
    ent = crearEntorno({ maxContextos: 1 });
    const op = { msPorPaso: 900, msTotal: 8000 };
    let exitos = 0;
    let fallos = 0;
    let credencial = 0;
    for (const [i, escenario] of SECUENCIA.entries()) {
      const auth = new PlaywrightSolAuth(ent.pool, { ...op, urlInicio: sol.urlPara(escenario) });
      const e = await errorDe(auth.verificar(CRED));
      if (e === undefined) exitos++;
      else {
        fallos++;
        if (e instanceof ErrorCredencial) credencial++;
      }
      // tras CADA verificación, ok o falla: nada abierto
      expect(ent.contextosAbiertos(), `contextos tras la verificación ${i} (${JSON.stringify(escenario)})`).toBe(0);
      expect(ent.paginasAbiertas(), `páginas tras la verificación ${i}`).toBe(0);
    }
    expect(exitos + fallos).toBe(20);
    expect(exitos).toBe(SECUENCIA.filter((e) => e === "ok" || typeof e === "object").length);
    expect(credencial).toBe(SECUENCIA.filter((e) => e === "clave_rechazada").length);
    expect(sol.contadores.postSalida).toBe(exitos);
    expect(ent.lanzados()).toBe(1); // los fallos no matan el navegador
  }, 60_000);

  it("con 6 verificaciones a la vez y maxContextos 2, nunca hay más de 2 contextos abiertos", async () => {
    ent = crearEntorno({ maxContextos: 2 });
    let pico = 0;
    const reloj = setInterval(() => (pico = Math.max(pico, ent.contextosAbiertos())), 15);
    try {
      const op = { msPorPaso: 5000, msTotal: 30_000, urlInicio: sol.url };
      const rs = await Promise.all(Array.from({ length: 6 }, () => new PlaywrightSolAuth(ent.pool, op).verificar(CRED).then(() => "ok")));
      expect(rs).toEqual(Array(6).fill("ok"));
    } finally {
      clearInterval(reloj);
    }
    expect(pico).toBeGreaterThan(0);
    expect(pico).toBeLessThanOrEqual(2);
    expect(sol.contadores.postSalida).toBe(6);
    expect(ent.contextosAbiertos()).toBe(0);
  }, 60_000);
});
