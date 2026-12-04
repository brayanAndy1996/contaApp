/**
 * Ayudas mínimas de las pruebas del lector del archivo del SIRE (044, T1). Solo pruebas.
 * Copia reducida de `packages/sunat/src/http/pruebas/ayudas-http.ts` (spec 041): este paquete no puede importar `sunat`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { expect } from "vitest";
import * as errores from "../errores.js";

/** Texto sensible que no puede aparecer en ningún error (041, CA-12). */
const CANARIOS = {
  clientSecret: "CANARIO-SECRET-xyz",
  claveSol: "CANARIO-SOL-clave",
  token: "CANARIO-TOKEN-eyJhbGciOi.abc",
} as const;
export const SECRETOS: readonly string[] = [CANARIOS.clientSecret, CANARIOS.claveSol, CANARIOS.token];

export type NombreClase = "ErrorDatosSire" | "ErrorPortalSire" | "ErrorDatos" | "ErrorPortal";

/** Clase de `errores.ts`; si aún no existe lanza «no implementado» (rojo por la razón correcta). */
export function claseError(nombre: NombreClase): new (...a: never[]) => Error {
  const c = (errores as unknown as Record<string, unknown>)[nombre];
  if (typeof c !== "function") throw new Error(`no implementado: errores.${nombre}`);
  return c as new (...a: never[]) => Error;
}

/** Versión síncrona de «devuelve lo que lanza la función»; si no lanza, falla. */
export function capturarSync(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("no implementado")) throw e;
    return e;
  }
  throw new Error("se esperaba un error y la función no lanzó");
}

/** Afirma la clase (y su base `ErrorX` si es una subclase `*Sire`) y, si se pide, el `detalle` literal. */
export function esperarError(e: unknown, nombre: NombreClase, detalle?: string): void {
  const Clase = claseError(nombre);
  expect(e, `se esperaba ${nombre}`).toBeInstanceOf(Clase);
  if (nombre.endsWith("Sire")) {
    expect(e).toBeInstanceOf(claseError(nombre.replace(/Sire$/, "") as NombreClase));
  }
  if (detalle !== undefined) expect((e as { detalle?: unknown }).detalle).toBe(detalle);
}

/** CA-12: ningún secreto en `message`, `stack`, `JSON.stringify`, `inspect`, `String` ni `cause`. */
export function sinSecretos(e: unknown, secretos: readonly string[] = SECRETOS): void {
  expect(e).toBeInstanceOf(Error);
  const err = e as Error;
  const vistas = [
    err.message,
    err.stack ?? "",
    JSON.stringify(err),
    inspect(err, { depth: 8, showHidden: true }),
    String(err),
    String((err as { cause?: unknown }).cause ?? ""),
  ].join("\n");
  for (const s of secretos) expect(vistas, `el secreto ${s} aparece en el error`).not.toContain(s);
  expect((err as { cause?: unknown }).cause).toBeUndefined();
}

const DIR_FIXTURES = join(__dirname, "..", "..", "..", "..", "fixtures", "sire", "http");
export function fixture(nombre: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR_FIXTURES, nombre)));
}
