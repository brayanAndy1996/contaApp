// Spec 037 · T16 (H-3). Ramas de la purga movida a `{raíz}/.purga/` antes de vaciarla: cambios por enlaces entre la comprobación y el
// uso (en la carpeta del cliente, en su padre y en una subcarpeta ya movida), restos de un corte, objetos que otro proceso borra a la
// vez y `.purga` que no es una carpeta real. Los cambios se fuerzan de forma determinista envolviendo `node:fs/promises`.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

type Gancho = (ruta: string) => void;
const g = vi.hoisted(() => ({ antes: new Map<string, Gancho>() }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const envolver =
    <F extends (...a: never[]) => Promise<unknown>>(op: string, f: F) =>
    (...a: Parameters<F>) => {
      const gancho = g.antes.get(op);
      if (gancho !== undefined) {
        try {
          gancho(String(a[0]));
        } catch (e) {
          return Promise.reject(e);
        }
      }
      return f(...a);
    };
  return {
    ...real,
    rename: envolver("rename", real.rename as never),
    readdir: envolver("readdir", real.readdir as never),
    lstat: envolver("lstat", real.lstat as never),
    realpath: envolver("realpath", real.realpath as never),
    mkdir: envolver("mkdir", real.mkdir as never),
  };
});

import { LocalStorage, RutaStorageError, StorageIOError } from "./index.js";

const raices: string[] = [];
afterAll(() => {
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});
afterEach(() => g.antes.clear());
const temporal = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  raices.push(d);
  return d;
};

/** Raíz con `xml/{t}/{c}/a.xml` y `xml/{t}/{c}/sub/b.xml`, y una carpeta de fuera con `ajeno.txt`. */
function escenario() {
  const raiz = temporal("purga-carrera-");
  const fuera = temporal("purga-carrera-fuera-");
  writeFileSync(join(fuera, "ajeno.txt"), "no-se-borra");
  const t = randomUUID();
  const c = randomUUID();
  const dir = join(raiz, "xml", t, c);
  mkdirSync(join(dir, "sub"), { recursive: true });
  writeFileSync(join(dir, "a.xml"), "a");
  writeFileSync(join(dir, "sub", "b.xml"), "b");
  return { raiz, fuera, t, c, dir, prefijo: `xml/${t}/${c}/`, s: new LocalStorage(raiz) };
}

/** Una vez: el primer `op` cuya ruta cumple `cumple` ejecuta `hacer` antes de la llamada real. */
function unaVez(op: string, cumple: (r: string) => boolean, hacer: Gancho): void {
  g.antes.set(op, (r) => {
    if (!cumple(r)) return;
    g.antes.delete(op);
    hacer(r);
  });
}

describe("LocalStorage.eliminarPrefijo · carreras con la carpeta movida a .purga", () => {
  it("borra todo y no deja nada en .purga ni en el prefijo", async () => {
    const e = escenario();
    expect(await e.s.eliminarPrefijo(e.prefijo)).toBe(2);
    expect(existsSync(e.dir)).toBe(false);
    expect(readdirSync(join(e.raiz, ".purga"))).toEqual([]);
  });

  it("la carpeta del cliente cambiada por un enlace justo antes del rename: se quita el enlace, es error y lo de fuera queda", async () => {
    const e = escenario();
    unaVez("rename", (r) => r === e.dir, () => {
      renameSync(e.dir, `${e.dir}.orig`);
      symlinkSync(e.fuera, e.dir);
    });
    await expect(e.s.eliminarPrefijo(e.prefijo)).rejects.toBeInstanceOf(RutaStorageError);
    expect(existsSync(join(e.fuera, "ajeno.txt"))).toBe(true);
    expect(readdirSync(join(e.raiz, ".purga"))).toEqual([]);
  });

  it("el padre {area}/{tenant} cambiado por un enlace antes del rename: error sin mover ni borrar nada de fuera", async () => {
    const e = escenario();
    const tenant = join(e.raiz, "xml", e.t);
    mkdirSync(join(e.fuera, e.c), { recursive: true });
    writeFileSync(join(e.fuera, e.c, "x.xml"), "fuera");
    unaVez("realpath", (r) => r === tenant, () => {
      renameSync(tenant, `${tenant}.orig`);
      symlinkSync(e.fuera, tenant);
    });
    await expect(e.s.eliminarPrefijo(e.prefijo)).rejects.toBeInstanceOf(RutaStorageError);
    expect(existsSync(join(e.fuera, e.c, "x.xml"))).toBe(true);
  });

  it("una subcarpeta ya movida cambiada por un enlace antes de leerla: error y lo de fuera queda", async () => {
    const e = escenario();
    unaVez("readdir", (r) => r.includes(`${join(e.raiz, ".purga")}/`) && r.endsWith("/sub"), (r) => {
      renameSync(r, `${r}.orig`);
      symlinkSync(e.fuera, r);
    });
    await expect(e.s.eliminarPrefijo(e.prefijo)).rejects.toBeInstanceOf(RutaStorageError);
    expect(existsSync(join(e.fuera, "ajeno.txt"))).toBe(true);
  });

  it("los restos de un corte en .purga del mismo prefijo se borran aunque el prefijo ya no exista; los de otro cliente no", async () => {
    const e = escenario();
    const purga = join(e.raiz, ".purga");
    const resto = join(purga, `xml.${e.t}.${e.c}.${randomUUID()}`);
    const otro = join(purga, `xml.${e.t}.${randomUUID()}.${randomUUID()}`);
    mkdirSync(join(resto, "hondo"), { recursive: true });
    mkdirSync(otro, { recursive: true });
    writeFileSync(join(resto, "hondo", "r.xml"), "r");
    writeFileSync(join(otro, "o.xml"), "o");
    rmSync(e.dir, { recursive: true });
    expect(await e.s.eliminarPrefijo(e.prefijo)).toBe(1);
    expect(existsSync(resto)).toBe(false);
    expect(existsSync(join(otro, "o.xml"))).toBe(true);
  });

  it("sin .purga ni prefijo devuelve 0", async () => {
    const e = escenario();
    rmSync(e.dir, { recursive: true });
    expect(await e.s.eliminarPrefijo(e.prefijo)).toBe(0);
    expect(existsSync(join(e.raiz, ".purga"))).toBe(false);
  });

  it.each([
    ["un enlace", (raiz: string, fuera: string) => symlinkSync(fuera, join(raiz, ".purga"))],
    ["un archivo", (raiz: string) => writeFileSync(join(raiz, ".purga"), "x")],
  ])(".purga que es %s se rechaza sin borrar nada", async (_n, crear) => {
    const e = escenario();
    crear(e.raiz, e.fuera);
    await expect(e.s.eliminarPrefijo(e.prefijo)).rejects.toBeInstanceOf(RutaStorageError);
    expect(existsSync(join(e.dir, "a.xml"))).toBe(true);
    expect(existsSync(join(e.fuera, "ajeno.txt"))).toBe(true);
  });

  it("un fallo de mkdir de .purga que no es EEXIST da StorageIOError sin rutas", async () => {
    const e = escenario();
    g.antes.set("mkdir", () => {
      throw Object.assign(new Error(`EACCES ${e.raiz}`), { code: "EACCES" });
    });
    const error = (await e.s.eliminarPrefijo(e.prefijo).catch((x: unknown) => x)) as Error;
    expect(error).toBeInstanceOf(StorageIOError);
    expect(error.message).not.toContain(e.raiz);
    expect(existsSync(join(e.dir, "a.xml"))).toBe(true);
  });

  it("lo que otro proceso borra a la vez (la carpeta antes del rename, una entrada antes de su lstat, una subcarpeta antes de verificarla) no es error", async () => {
    const e1 = escenario();
    unaVez("rename", (r) => r === e1.dir, (r) => rmSync(r, { recursive: true }));
    expect(await e1.s.eliminarPrefijo(e1.prefijo)).toBe(0);

    const e2 = escenario();
    unaVez("lstat", (r) => r.endsWith("/a.xml"), (r) => rmSync(r));
    expect(await e2.s.eliminarPrefijo(e2.prefijo)).toBe(1);

    const e3 = escenario();
    unaVez("realpath", (r) => r.includes(`${join(e3.raiz, ".purga")}/`) && r.endsWith("/sub"), (r) =>
      rmSync(r, { recursive: true }),
    );
    expect(await e3.s.eliminarPrefijo(e3.prefijo)).toBe(1);

    const e4 = escenario();
    unaVez("lstat", (r) => r.startsWith(`${join(e4.raiz, ".purga")}/xml.`) && !r.slice(join(e4.raiz, ".purga").length + 1).includes("/"), (r) =>
      rmSync(r, { recursive: true }),
    );
    expect(await e4.s.eliminarPrefijo(e4.prefijo)).toBe(0);
  });
});
