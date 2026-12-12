// 045 · T8 ronda 2 (adversario) · Recursos (CA-8) tras T9 (H10). Navegador que muere justo después de instalar la
// barrera CDP y navegador congelado (vivo pero sin responder): ninguna verificación puede colgarse ni dejar el cupo tomado.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { ErrorSunat } from "@contapp/sunat";
import { chromium, type Browser } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, dormir, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, crearSolHostil, type EntornoAdv, type SolHostil } from "../test/adv/hostil.js";

const OP = { msPorPaso: 1500, msTotal: 5000 };
let ent: EntornoAdv | undefined;
let hostil: SolHostil | undefined;
const congelados: number[] = [];
afterEach(async () => {
  for (const pid of congelados.splice(0)) {
    try {
      process.kill(pid, "SIGCONT");
    } catch {
      // ya no existe
    }
  }
  // Con tope: si el pool quedó colgado (lo que estas pruebas buscan), se cierran los navegadores directamente.
  if (ent) {
    await Promise.race([ent.pool.cerrar().catch(() => undefined), dormir(3000)]);
    for (const b of ent.navegadores) await b.close().catch(() => undefined);
  }
  await hostil?.cerrar();
  ent = undefined;
  hostil = undefined;
});

/** Chromium aislado de la red con una marca en su línea de órdenes para encontrar su proceso principal. */
function lanzarMarcado(marca: string): Promise<Browser> {
  return chromium.launch({ args: ["--host-resolver-rules=MAP * 127.0.0.1", "--no-proxy-server", `--adv-marca=${marca}`] });
}

function pidPrincipal(marca: string): number {
  return Number(execFileSync("pgrep", ["-o", "-f", `adv-marca=${marca}`]).toString().trim());
}

describe("adv r2 · pool · navegador congelado", () => {
  it("el proceso de Chromium se congela (SIGSTOP) al pedir el login: verificar termina dentro de msTotal + margen", async () => {
    const marca = randomUUID();
    ent = crearEntornoAdv({ lanzar: () => lanzarMarcado(marca) });
    hostil = await crearSolHostil({
      rutas: {
        "/v1/clientessol/x/oauth2/loginMenuSol": (_q, res) => {
          const pid = pidPrincipal(marca);
          congelados.push(pid);
          process.kill(pid, "SIGSTOP");
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<!doctype html><title>x</title>");
        },
      },
    });
    const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: hostil.url });
    const t0 = Date.now();
    const r = await Promise.race([errorDe(auth.verificar(CRED)), dormir(OP.msTotal + 6000).then(() => "colgado")]);
    expect({ r: r === "colgado" ? "colgado" : r instanceof ErrorSunat ? "tipado" : "otro", ms: Date.now() - t0 }).toMatchObject({
      r: "tipado",
    });
  }, 40_000);
});

describe("adv r2 · pool · navegador que muere justo tras instalar la barrera", () => {
  it("Chromium muere mientras se instala la barrera CDP (hasta 10 lanzamientos): cada trabajo termina tipado y pool.cerrar() también", async () => {
    let lanzados = 0;
    ent = crearEntornoAdv({
      maxContextos: 1,
      lanzar: async () => {
        const b = await chromium.launch({ args: ["--host-resolver-rules=MAP * 127.0.0.1", "--no-proxy-server"] });
        lanzados++;
        setTimeout(() => void b.close().catch(() => undefined), 0);
        return b;
      },
    });
    const resultados: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = await Promise.race([errorDe(ent.pool.conContexto(async () => "x")), dormir(6000).then(() => "colgado")]);
      resultados.push(r === "colgado" ? `colgado (lanzamiento ${lanzados})` : r instanceof ErrorSunat || r === undefined ? "ok" : "otro");
      if (r === "colgado") break;
    }
    const cierre = await Promise.race([ent.pool.cerrar().then(() => "cerrado"), dormir(5000).then(() => "colgado")]);
    expect({ resultados, cierre }).toEqual({ resultados: resultados.map(() => "ok"), cierre: "cerrado" });
  }, 60_000);
});
