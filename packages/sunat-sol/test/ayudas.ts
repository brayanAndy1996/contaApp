// Ayudas compartidas de las pruebas de 045 (T3). No son pruebas: solo se importan desde `src/*.spec.ts`.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { chromium, type Browser } from "playwright";
import { vi } from "vitest";
import type { CredencialSol } from "@contapp/sunat";
import { PoolNavegador } from "../src/navegador.js";

export * from "./sol-falso/index.js";

/** Credencial sintética de las pruebas que no vigilan fugas. */
export const CRED: CredencialSol = { ruc: "20999999991", usuarioSol: "USUPRUEBA", claveSol: "clave-falsa-123" };

/** Canarios (041 CA-12): los tres contienen «CANARIO», así un regex atrapa también copias parciales o escapadas. */
export const CANARIOS = { ruc: "20CANARIO11", usuario: "CANARIO-USUARIO", clave: "CANARIO-clave-Ñ$9" } as const;
export const CRED_CANARIO: CredencialSol = { ruc: CANARIOS.ruc, usuarioSol: CANARIOS.usuario, claveSol: CANARIOS.clave };

/** Tiempos cortos para que la suite sea rápida. `msPorPaso` también es lo que tarda en fallar una pantalla desconocida. */
export const OP: { msPorPaso: number; msTotal: number } = { msPorPaso: 2500, msTotal: 20_000 };

export const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Pool con Chromium real que recuerda cada navegador lanzado, para medir contextos y páginas abiertos desde fuera. */
export interface Entorno {
  pool: PoolNavegador;
  navegadores: Browser[];
  lanzados(): number;
  /** Contextos abiertos hoy en todos los navegadores vivos. */
  contextosAbiertos(): number;
  /** Páginas abiertas hoy en todos los contextos vivos. */
  paginasAbiertas(): number;
  cerrar(): Promise<void>;
}

export function crearEntorno(op: { maxContextos?: number; reciclarCada?: number } = {}): Entorno {
  const navegadores: Browser[] = [];
  const pool = new PoolNavegador({
    maxContextos: op.maxContextos ?? 2,
    reciclarCada: op.reciclarCada ?? 50,
    lanzar: async () => {
      const b = await chromium.launch();
      navegadores.push(b);
      return b;
    },
  });
  const vivos = (): Browser[] => navegadores.filter((b) => b.isConnected());
  return {
    pool,
    navegadores,
    lanzados: () => navegadores.length,
    contextosAbiertos: () => vivos().reduce((n, b) => n + b.contexts().length, 0),
    paginasAbiertas: () => vivos().reduce((n, b) => n + b.contexts().reduce((m, c) => m + c.pages().length, 0), 0),
    async cerrar() {
      await pool.cerrar();
      for (const b of navegadores) await b.close().catch(() => undefined);
    },
  };
}

/** Lo que lanza una promesa (o `undefined` si resuelve). */
export async function errorDe(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return e;
  }
}

/** Todo texto que un error deja ver a quien lo registre o lo serialice. */
export function superficies(e: unknown): string[] {
  const err = e as { message?: unknown; stack?: unknown; cause?: unknown };
  let json = "";
  try {
    json = JSON.stringify(e) ?? "";
  } catch {
    json = "";
  }
  return [
    String(err?.message ?? ""),
    String(err?.stack ?? ""),
    String(e),
    json,
    inspect(e, { depth: 10, showHidden: true }),
    err?.cause === undefined ? "" : inspect(err.cause, { depth: 10, showHidden: true }),
  ];
}

/** Recoge lo que se escriba a consola o a stdout/stderr mientras dure (sin dejarlo salir). */
export interface Espia {
  texto(): string;
  restaurar(): void;
}
export function espiarSalidas(): Espia {
  const trozos: string[] = [];
  const guardar = (...a: unknown[]): void => {
    trozos.push(a.map((x) => (typeof x === "string" ? x : inspect(x, { depth: 6 }))).join(" "));
  };
  const espias = [
    ...(["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(guardar)),
    vi.spyOn(process.stdout, "write").mockImplementation(((c: unknown) => (guardar(String(c)), true)) as never),
    vi.spyOn(process.stderr, "write").mockImplementation(((c: unknown) => (guardar(String(c)), true)) as never),
  ];
  return {
    texto: () => trozos.join("\n"),
    restaurar: () => espias.forEach((s) => s.mockRestore()),
  };
}

const EXT_ARTEFACTO = /\.(webm|mp4|png|jpe?g|zip|trace|network|har)$/i;
/** Archivos de captura, traza o video bajo `dir` (profundidad limitada; ignora lo que no se pueda leer). */
export function listarArtefactos(dir: string, profundidad = 3): string[] {
  const r: string[] = [];
  const ir = (d: string, p: number): void => {
    let nombres: string[];
    try {
      nombres = readdirSync(d);
    } catch {
      return;
    }
    for (const n of nombres) {
      const ruta = join(d, n);
      try {
        const s = statSync(ruta);
        if (s.isDirectory()) {
          if (p > 0 && !n.startsWith("node_modules") && !n.startsWith(".")) ir(ruta, p - 1);
        } else if (EXT_ARTEFACTO.test(n)) r.push(ruta);
      } catch {
        // desapareció entre readdir y stat
      }
    }
  };
  ir(dir, profundidad);
  return r.sort();
}
