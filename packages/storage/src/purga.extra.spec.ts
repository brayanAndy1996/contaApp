// Spec 037 · T7. Ramas de `LocalStorage.eliminarPrefijo` que las pruebas de T1 no alcanzan: subcarpetas, tramos que no son carpeta
// y fallos de E/S (se simulan sobre `node:fs/promises`; nunca se filtran rutas ni el mensaje del sistema).
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const fallo = vi.hoisted(() => ({ op: "" as string, codigo: "EIO" }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const envolver =
    <F extends (...a: never[]) => Promise<unknown>>(nombre: string, f: F) =>
    (...a: Parameters<F>) => {
      if (fallo.op === nombre) {
        return Promise.reject(Object.assign(new Error(`EIO secreto ${String(a[0])}`), { code: fallo.codigo }));
      }
      return f(...a);
    };
  return {
    ...real,
    realpath: envolver("realpath", real.realpath as never),
    lstat: envolver("lstat", real.lstat as never),
    readdir: envolver("readdir", real.readdir as never),
    unlink: envolver("unlink", real.unlink as never),
    rmdir: envolver("rmdir", real.rmdir as never),
  };
});

import { LocalStorage, RutaStorageError, StorageIOError } from "./index.js";

const raices: string[] = [];
afterAll(() => {
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});
afterEach(() => {
  fallo.op = "";
  fallo.codigo = "EIO";
});
const nueva = (): { s: LocalStorage; raiz: string } => {
  const raiz = mkdtempSync(join(tmpdir(), "storage-purga-extra-"));
  raices.push(raiz);
  return { s: new LocalStorage(raiz), raiz };
};

describe("LocalStorage.eliminarPrefijo · ramas", () => {
  it("vacía subcarpetas reales del prefijo y cuenta todos los archivos", async () => {
    const { s, raiz } = nueva();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t, c, "sub", "hondo"), { recursive: true });
    writeFileSync(join(raiz, "xml", t, c, "a.xml"), "x");
    writeFileSync(join(raiz, "xml", t, c, "sub", "b.xml"), "x");
    writeFileSync(join(raiz, "xml", t, c, "sub", "hondo", "c.xml"), "x");
    expect(await s.eliminarPrefijo(`xml/${t}/${c}/`)).toBe(3);
    expect(existsSync(join(raiz, "xml", t, c))).toBe(false);
  });

  it("un tramo del prefijo que es un archivo (no carpeta) se rechaza con RutaStorageError", async () => {
    const { s, raiz } = nueva();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml"), { recursive: true });
    writeFileSync(join(raiz, "xml", t), "x");
    await expect(s.eliminarPrefijo(`xml/${t}/${c}/`)).rejects.toBeInstanceOf(RutaStorageError);
  });

  it.each(["realpath", "lstat", "readdir", "unlink"])("un fallo de E/S en %s da StorageIOError sin filtrar rutas ni el mensaje del sistema", async (op) => {
    const { s, raiz } = nueva();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "buzon", t, c), { recursive: true });
    writeFileSync(join(raiz, "buzon", t, c, "a.txt"), "x");
    fallo.op = op;
    const error = (await s.eliminarPrefijo(`buzon/${t}/${c}/`).then(
      () => undefined,
      (e: unknown) => e,
    )) as Error | undefined;
    expect(error).toBeInstanceOf(StorageIOError);
    expect(error!.message).not.toContain("secreto");
    expect(error!.message).not.toContain(raiz);
  });

  it("rmdir que falla (carpeta con un objeto tardío) no es error: la purga cuenta lo borrado", async () => {
    const { s, raiz } = nueva();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "archivos", t, c, "sub"), { recursive: true });
    writeFileSync(join(raiz, "archivos", t, c, "a.zip"), "x");
    fallo.op = "rmdir";
    expect(await s.eliminarPrefijo(`archivos/${t}/${c}/`)).toBe(1);
  });

  it.each(["readdir", "unlink"])("%s con ENOENT (otro proceso ya borró el objeto) no es error", async (op) => {
    const { s, raiz } = nueva();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t, c), { recursive: true });
    writeFileSync(join(raiz, "xml", t, c, "a.xml"), "x");
    fallo.op = op;
    fallo.codigo = "ENOENT";
    await expect(s.eliminarPrefijo(`xml/${t}/${c}/`)).resolves.toBeTypeOf("number");
  });
});
