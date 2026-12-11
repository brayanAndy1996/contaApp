// 045 · T8 (adversario) · Recursos (CA-8). Tope de contextos bajo carga, navegador que muere a mitad, `cerrar()` del pool
// concurrente o con trabajos en vuelo, lanzamientos que fallan o devuelven un navegador muerto, reciclado con trabajos vivos
// y 20 verificaciones contra páginas hostiles (popups, páginas colgadas). Nada puede quedar abierto ni colgarse.
import { ErrorSunat } from "@contapp/sunat";
import { chromium, type Browser } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import { ErrorTransitorioSol } from "./errores.js";
import { PoolNavegador } from "./navegador.js";
import { abrirSesionSol } from "./sesion.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, crearSolFalso, dormir, errorDe, type SolFalso } from "../test/ayudas.js";
import { crearEntornoAdv, crearSolHostil, type EntornoAdv, type SolHostil } from "../test/adv/hostil.js";

const OP = { msPorPaso: 2000, msTotal: 10_000 };
let ent: EntornoAdv | undefined;
let falso: SolFalso | undefined;
let hostil: SolHostil | undefined;
const extras: Browser[] = [];
afterEach(async () => {
  await ent?.cerrar();
  await falso?.cerrar();
  await hostil?.cerrar();
  for (const b of extras.splice(0)) await b.close().catch(() => undefined);
  ent = undefined;
  falso = undefined;
  hostil = undefined;
});

/** Muestrea cada 10 ms el máximo de contextos abiertos a la vez. */
function medirContextos(e: EntornoAdv): { max: () => number; parar: () => void } {
  let max = 0;
  const t = setInterval(() => (max = Math.max(max, e.contextosAbiertos())), 10);
  return { max: () => max, parar: () => clearInterval(t) };
}

describe("adv · pool · tope y concurrencia", () => {
  it("6 verificaciones a la vez con maxContextos=2 (SOL lento): nunca más de 2 contextos y todas terminan", async () => {
    ent = crearEntornoAdv({ maxContextos: 2 });
    falso = await crearSolFalso({ retrasoMs: 150 });
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.urlPara("lento") });
    const m = medirContextos(ent);
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => auth.verificar(CRED)));
    m.parar();
    expect(m.max()).toBeLessThanOrEqual(2);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(6);
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("primeros trabajos simultáneos con un lanzamiento lento: se lanza UN navegador, no uno por trabajo", async () => {
    let lanzados = 0;
    ent = crearEntornoAdv({
      maxContextos: 3,
      lanzar: async () => {
        lanzados++;
        await dormir(400);
        return chromium.launch();
      },
    });
    falso = await crearSolFalso();
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.url });
    await Promise.all([auth.verificar(CRED), auth.verificar(CRED), auth.verificar(CRED)]);
    expect(lanzados).toBe(1);
  });

  it("reciclarCada=1 con 2 trabajos simultáneos en un SOL lento: reciclar no mata el navegador de un trabajo vivo", async () => {
    ent = crearEntornoAdv({ maxContextos: 2, reciclarCada: 1 });
    falso = await crearSolFalso({ retrasoMs: 200 });
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.urlPara("lento") });
    const r = await Promise.allSettled([auth.verificar(CRED), auth.verificar(CRED), auth.verificar(CRED)]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    await dormir(200);
    expect(ent.navegadores.filter((b) => b.isConnected())).toHaveLength(0); // todos reciclados y cerrados
  });
});

describe("adv · pool · navegador que muere y lanzamientos que fallan", () => {
  it("el navegador se cierra desde fuera a mitad del login: error tipado, cero contextos y el siguiente trabajo relanza", async () => {
    ent = crearEntornoAdv({ maxContextos: 2 });
    falso = await crearSolFalso({ retrasoMs: 400 });
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.urlPara("lento") });
    const p = errorDe(auth.verificar(CRED));
    await dormir(600);
    await ent.navegadores[0]?.close();
    const e = await p;
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect(ent.contextosAbiertos()).toBe(0);
    await expect(new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.url }).verificar(CRED)).resolves.toBeUndefined();
    expect(ent.navegadores).toHaveLength(2);
  });

  it("lanzar falla una vez: error transitorio y el siguiente trabajo vuelve a lanzar (la falla no queda en caché)", async () => {
    let n = 0;
    ent = crearEntornoAdv({
      lanzar: async () => {
        if (n++ === 0) throw new Error("chromium no arrancó /ruta/secreta");
        return chromium.launch();
      },
    });
    falso = await crearSolFalso();
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.url });
    const e = await errorDe(auth.verificar(CRED));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect(String((e as Error).message)).not.toContain("/ruta/secreta");
    await expect(auth.verificar(CRED)).resolves.toBeUndefined();
  });

  it("lanzar devuelve siempre un navegador ya desconectado: falla acotado, sin bucle infinito de lanzamientos", async () => {
    let lanzados = 0;
    ent = crearEntornoAdv({
      lanzar: async () => {
        lanzados++;
        const b = await chromium.launch();
        extras.push(b);
        await b.close();
        return b;
      },
    });
    const t0 = Date.now();
    const e = await Promise.race([
      errorDe(ent.pool.conContexto(async () => "no debió entrar")),
      dormir(8000).then(() => "colgado"),
    ]);
    const ms = Date.now() - t0;
    const intentos = lanzados;
    await ent.pool.cerrar(); // corta el bucle si sigue vivo
    expect({ tipado: e instanceof ErrorSunat, acotado: ms < 8000, pocosIntentos: intentos <= 3, intentos }).toMatchObject({
      tipado: true,
      acotado: true,
      pocosIntentos: true,
    });
  });
});

describe("adv · pool · cerrar() en mal momento", () => {
  it("pool.cerrar() con una verificación en vuelo: la verificación falla tipada y no queda ningún navegador vivo", async () => {
    ent = crearEntornoAdv({ maxContextos: 2 });
    falso = await crearSolFalso({ retrasoMs: 300 });
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: falso.urlPara("lento") });
    const p = errorDe(auth.verificar(CRED));
    await dormir(500);
    await ent.pool.cerrar();
    expect(await p).toBeInstanceOf(ErrorSunat);
    expect(ent.navegadores.filter((b) => b.isConnected())).toHaveLength(0);
  });

  it("dos cerrar() concurrentes mientras el navegador se está lanzando: ninguno lanza y el navegador tardío también se cierra", async () => {
    let lanzado: Browser | undefined;
    const pool = new PoolNavegador({
      maxContextos: 1,
      reciclarCada: 5,
      lanzar: async () => {
        await dormir(500);
        lanzado = await chromium.launch();
        extras.push(lanzado);
        return lanzado;
      },
    });
    const trabajo = errorDe(pool.conContexto(async () => "x"));
    await dormir(100);
    await Promise.all([pool.cerrar(), pool.cerrar()]);
    expect(await trabajo).toBeInstanceOf(ErrorSunat);
    await dormir(600);
    expect(lanzado?.isConnected() ?? false).toBe(false);
  });

  it("sesion.cerrar() concurrente con pool.cerrar(): ambos terminan y no queda nada abierto", async () => {
    ent = crearEntornoAdv({ maxContextos: 1 });
    falso = await crearSolFalso();
    const s = await abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: falso.url });
    await Promise.all([s.cerrar(), ent.pool.cerrar(), s.cerrar()]);
    expect(ent.contextosAbiertos()).toBe(0);
    expect(ent.navegadores.filter((b) => b.isConnected())).toHaveLength(0);
  });
});

describe("adv · pool · 20 verificaciones contra páginas hostiles", () => {
  it("popups, páginas colgadas y claves rechazadas intercaladas: cero contextos y páginas al final, un solo navegador", async () => {
    ent = crearEntornoAdv({ maxContextos: 2 });
    hostil = await crearSolHostil({
      extraMenu: `<script>window.open('/cl-ti-itmenu/popup1'); window.open('/cl-ti-itmenu/popup2');
        var f = document.createElement('iframe'); f.src = '/cl-ti-itmenu/colgado'; document.body.appendChild(f);</script>`,
      rutas: {
        "/cl-ti-itmenu/colgado": (_q, res) => {
          res.writeHead(200, { "content-type": "text/html" });
          res.write("<html><body>"); // nunca termina
        },
      },
    });
    falso = await crearSolFalso();
    const urls = [hostil.url, falso.urlPara("clave_rechazada"), falso.urlPara("desconocida"), falso.urlPara("captcha_iframe")];
    const r: string[] = [];
    for (let i = 0; i < 20; i++) {
      const auth = new PlaywrightSolAuth(ent.pool, { msPorPaso: 1200, msTotal: 6000, urlInicio: urls[i % urls.length] });
      const e = await errorDe(auth.verificar(CRED));
      r.push(e === undefined ? "ok" : (e as Error).constructor.name);
      expect(ent.contextosAbiertos()).toBe(0);
      expect(ent.paginasAbiertas()).toBe(0);
    }
    expect(r.filter((x) => x === "ok")).toHaveLength(5);
    expect(ent.navegadores).toHaveLength(1);
  });
});
