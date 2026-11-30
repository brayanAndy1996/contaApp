// Spec 037 · T17 · ronda adversarial 2 (storage). Ataques sobre `LocalStorage.eliminarPrefijo` tras T16 (H-3: la carpeta del cliente se
// mueve a `{raíz}/.purga/` y se vacía desde ahí). Los cambios del disco se fuerzan de forma determinista envolviendo `node:fs/promises`
// (como purga-carrera.spec.ts). Cada rojo es un hallazgo (ver el informe de T17): no se debilita.
//   R2-S1  carrera entre la reverificación del padre (`igualA(dirname(dir))`, un `realpath`) y el `rename`: el padre `{area}/{tenant}`
//          cambiado por un enlace a una carpeta de fuera JUSTO antes del `rename`. El `rename` resuelve el enlace, mueve la carpeta
//          homónima de fuera a `.purga/` y la purga la vacía: nunca debe borrarse nada fuera de la raíz.
//   R2-S2  tres purgas del mismo prefijo a la vez (dos workers y un reintento) sobre ~300 objetos en carpetas anidadas: ninguna falla,
//          no queda nada del prefijo ni en `.purga/`, y el cliente vecino queda intacto.
//   R2-S3  escala (CPU, no reloj): 20.000 objetos en la carpeta del cliente y 20.000 restos de OTROS clientes en `.purga/`: las
//          llamadas al sistema de archivos crecen con lo del cliente (O(1) por objeto) y ninguna toca una entrada ajena de `.purga/`.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

type Gancho = (ruta: string) => void;
const g = vi.hoisted(() => ({ antes: new Map<string, Gancho>(), llamadas: [] as Array<[string, string]> }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const envolver =
    <F extends (...a: never[]) => Promise<unknown>>(op: string, f: F) =>
    (...a: Parameters<F>) => {
      g.llamadas.push([op, String(a[0])]);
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
    unlink: envolver("unlink", real.unlink as never),
  };
});

import { LocalStorage, rutaXml } from "./index.js";

const raices: string[] = [];
afterAll(() => {
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});
afterEach(() => {
  g.antes.clear();
  g.llamadas.length = 0;
});
const temporal = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  raices.push(d);
  return d;
};

describe("R2-S1 · el padre cambiado por un enlace entre su reverificación y el rename", () => {
  it("no mueve ni borra la carpeta homónima de fuera de la raíz", async () => {
    const raiz = temporal("adv037-r2-raiz-");
    const fuera = temporal("adv037-r2-fuera-");
    const t = randomUUID();
    const c = randomUUID();
    const dir = join(raiz, "xml", t, c);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.xml"), "a");
    // Fuera de la raíz, una carpeta con el mismo nombre que la del cliente (lo que un enlace en el padre haría alcanzable).
    mkdirSync(join(fuera, c), { recursive: true });
    writeFileSync(join(fuera, c, "ajeno.xml"), "no-se-borra");

    const tenant = join(raiz, "xml", t);
    g.antes.set("rename", (desde) => {
      if (desde !== dir) return;
      g.antes.delete("rename");
      // Ya pasó `igualA(dirname(dir))`: el padre real era el esperado. Ahora se cambia por un enlace.
      renameSync(tenant, `${tenant}.orig`);
      symlinkSync(fuera, tenant);
    });

    const s = new LocalStorage(raiz);
    await s.eliminarPrefijo(`xml/${t}/${c}/`).catch(() => undefined);
    expect(existsSync(join(fuera, c, "ajeno.xml")), "objeto de fuera de la raíz borrado por la purga").toBe(true);
    expect(existsSync(join(fuera, c, "ajeno.xml")) ? readFileSync(join(fuera, c, "ajeno.xml"), "utf8") : "").toBe("no-se-borra");
  });
});

describe("R2-S2 · tres purgas del mismo prefijo a la vez", () => {
  it("ninguna falla, el prefijo y .purga quedan vacíos y el vecino intacto", async () => {
    const raiz = temporal("adv037-r2-conc-");
    const s = new LocalStorage(raiz);
    const t = randomUUID();
    const a = randomUUID();
    const b = randomUUID();
    for (let i = 0; i < 60; i += 1) await s.guardar(rutaXml(t, a, randomUUID()), Uint8Array.from([i]));
    // Carpetas anidadas (restos que no crea `guardar`, pero que la purga debe vaciar igual).
    for (let i = 0; i < 12; i += 1) {
      const d = join(raiz, "xml", t, a, `sub${i}`, "hondo");
      mkdirSync(d, { recursive: true });
      for (let j = 0; j < 20; j += 1) writeFileSync(join(d, `${j}.xml`), "x");
    }
    const deB = rutaXml(t, b, randomUUID());
    await s.guardar(deB, Uint8Array.from([7]));

    const otros = [new LocalStorage(raiz), new LocalStorage(raiz)];
    const r = await Promise.allSettled([s, ...otros].map((x) => x.eliminarPrefijo(`xml/${t}/${a}/`)));
    expect(r.filter((x) => x.status === "rejected"), "ninguna purga concurrente falla").toEqual([]);
    expect(existsSync(join(raiz, "xml", t, a)) ? readdirSync(join(raiz, "xml", t, a)) : []).toEqual([]);
    expect(existsSync(join(raiz, ".purga")) ? readdirSync(join(raiz, ".purga")) : [], "restos en .purga").toEqual([]);
    expect(Array.from(await s.leer(deB))).toEqual([7]);
  });
});

describe("R2-S3 · escala: 20.000 objetos y 20.000 restos ajenos en .purga", () => {
  it("O(1) llamadas por objeto del cliente y ninguna sobre las entradas ajenas de .purga", async () => {
    const raiz = temporal("adv037-r2-escala-");
    const t = randomUUID();
    const a = randomUUID();
    const dir = join(raiz, "xml", t, a);
    mkdirSync(dir, { recursive: true });
    const N = 20_000;
    for (let i = 0; i < N; i += 1) writeFileSync(join(dir, `${i}.xml`), "");
    const purga = join(raiz, ".purga");
    mkdirSync(purga, { recursive: true });
    for (let i = 0; i < N; i += 1) mkdirSync(join(purga, `xml.${t}.${randomUUID()}.${randomUUID()}`));
    g.llamadas.length = 0;

    expect(await new LocalStorage(raiz).eliminarPrefijo(`xml/${t}/${a}/`)).toBe(N);
    const ajenas = g.llamadas.filter(([op, r]) => op !== "readdir" && r.startsWith(`${purga}/`) && !r.startsWith(`${purga}/xml.${t}.${a}.`));
    expect(ajenas.length, "llamadas sobre restos de otros clientes").toBe(0);
    expect(g.llamadas.length, "llamadas al sistema de archivos por objeto").toBeLessThanOrEqual(4 * N + 50);
    expect(readdirSync(purga)).toHaveLength(N);
  }, 300_000);
});
