// 046 T14-6 · Renderer caído durante «Abrir»: la operación falla cerrado y pronto con `ErrorTransitorioSol("navegador")`,
// nada más llega a SUNAT, el navegador se retira del pool (el siguiente trabajo usa otro) y no quedan rechazos sin manejar
// (vitest falla la corrida si alguno queda). La caída se provoca con CDP `Page.crash` al llegar el detalle de X.
import type http from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorTransitorioSol } from "./errores.js";
import { OP_BUZON, conSesion, crearPortal, credencial, topes } from "../test/portal-buzon.js";
import { dormir, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, type EntornoAdv } from "../test/adv/hostil.js";
import { crearVisorHostil, fechaDe, type FilaHostil, type VisorHostil } from "../test/adv/visor-hostil.js";

let ent: EntornoAdv;
const abiertos: VisorHostil[] = [];
beforeAll(() => {
  ent = crearEntornoAdv({ maxContextos: 1 });
});
afterAll(async () => {
  await ent.cerrar();
});
afterEach(async () => {
  for (const s of abiertos.splice(0)) await s.cerrar();
});

const Y = "7000099"; // NO leído
const X = "7000050"; // leído

const listado = (t: number, p: number): FilaHostil[] | null =>
  t === 1 && p === 1
    ? [
        { codMensaje: Y, indLeido: "0", fecMensaje: fechaDe(0) },
        { codMensaje: X, indLeido: "1", fecMensaje: fechaDe(1) },
      ]
    : null;

/** Hace caer el renderer de la única página abierta del navegador vivo. */
async function tumbarRenderer(): Promise<void> {
  const b = ent.navegadores.filter((n) => n.isConnected()).at(-1);
  const page = b?.contexts()[0]?.pages()[0];
  if (page === undefined) throw new Error("sin página");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.crash").catch(() => undefined);
}

describe("T14-6 · renderer caído", () => {
  it("al caer el renderer durante el detalle de X: navegador, pronto, nada más llega y el navegador se retira", async () => {
    const pendientes: http.ServerResponse[] = [];
    let caida: Promise<void> | null = null;
    const s = await crearVisorHostil({
      listado,
      totalPaginas: (t) => (t === 1 ? 1 : 0),
      interceptarLectura: (tipo, req, res) => {
        const cod = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("codigoMensaje");
        if (tipo !== "detalle" || cod !== X) return false;
        pendientes.push(res);
        caida ??= tumbarRenderer();
        return true;
      },
    });
    abiertos.push(s);
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial();
    let e: unknown;
    let ms = 0;
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      const t0 = Date.now();
      e = await errorDe(portal.obtenerMensaje(c, X, topes));
      ms = Date.now() - t0;
    });
    await caida;
    const navegadoresAntes = ent.navegadores.length;
    for (const r of pendientes) r.destroy();
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("navegador");
    expect(ms).toBeLessThan(OP_BUZON.msTotalCaptura);
    expect(s.lecturasDe(Y)).toEqual([]);
    // El navegador del renderer caído se retiró: el trabajo siguiente lanza otro.
    const c2 = credencial("20999999992");
    await conSesion(portal, c2, async () => {
      await portal.listarMensajes(c2, { cursor: null, limite: 200 });
    });
    expect(ent.navegadores.length).toBe(navegadoresAntes + 1);
    await dormir(200);
  });

  it("el script de arranque anula window.open en el visor (devuelve null y no abre ninguna página)", async () => {
    const vistos: string[] = [];
    const s = await crearVisorHostil({
      listado,
      totalPaginas: (t) => (t === 1 ? 1 : 0),
      extraVisor: `<script>try { var w = window.open('/adv/popup'); fetch('/adv/open?nulo=' + (w === null)); } catch (e) { fetch('/adv/open?nulo=error'); }</script>`,
      rutas: {
        "/adv/open": (q: http.IncomingMessage, res: http.ServerResponse) => {
          vistos.push(new URL(q.url ?? "/", "http://127.0.0.1").searchParams.get("nulo") ?? "");
          res.writeHead(204, { "cache-control": "no-store" });
          res.end();
        },
      },
    });
    abiertos.push(s);
    const portal = crearPortal(ent.pool, { ...OP_BUZON, urlInicio: s.url });
    const c = credencial("20999999993");
    await conSesion(portal, c, async () => {
      await portal.listarMensajes(c, { cursor: null, limite: 200 });
      await dormir(300);
      expect(ent.paginasAbiertas()).toBe(1);
    });
    expect(vistos.length).toBeGreaterThan(0);
    expect(vistos.every((v) => v === "true")).toBe(true);
  });
});
