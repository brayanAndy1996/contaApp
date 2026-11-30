// Spec 037 · T17 · ronda adversarial 2 (storage). Ataques sobre `LocalStorage.eliminarPrefijo` tras T16 (H-3: la carpeta del cliente se
// mueve a `{raíz}/.purga/` y se vacía desde ahí). Los cambios del disco se fuerzan de forma determinista envolviendo `node:fs/promises`
// (como purga-carrera.spec.ts). Cada rojo es un hallazgo (ver el informe de T17): no se debilita. R2-S1 es caracterización de H-5.
//   R2-S1  (H-5, LÍMITE ACEPTADO, prueba de caracterización) carrera entre la reverificación del padre (`igualA(dirname(dir))`, un
//          `realpath`) y el `rename`: el padre `{area}/{tenant}` cambiado por un enlace a una carpeta de fuera JUSTO antes del `rename`.
//          El `rename` resuelve el enlace, mueve la carpeta homónima de fuera a `.purga/` y la purga la vacía. Ver «Límites aceptados»
//          de docs/specs/037-eliminar-cliente/spec.md (decisión del usuario, 2026-11-29): Node no ofrece un `rename` que no siga
//          enlaces en tramos intermedios (no hay renameat/openat con O_NOFOLLOW), así que no se corrige en código. Mitigación de
//          despliegue: SOLO el usuario del worker puede escribir en STORAGE_DIR (raíz, `{area}`, `{tenant}`); quien no puede escribir
//          ahí no puede cambiar el padre por un enlace. Esta prueba fija el comportamiento ACTUAL: si cambia (para bien o para mal),
//          falla y obliga a actualizar la spec y esta prueba a la vez.
//   R2-S1b los permisos que deja la implementación: `.purga/` sin bits para grupo/otros (0o700) y las carpetas `{area}/{tenant}` con
//          el modo por defecto (0o777 & ~umask): la protección del padre depende del umask/permisos del despliegue.
//   R2-S2  tres purgas del mismo prefijo a la vez (dos workers y un reintento) sobre ~300 objetos en carpetas anidadas: ninguna falla,
//          no queda nada del prefijo ni en `.purga/`, y el cliente vecino queda intacto.
//   R2-S3  escala (CPU, no reloj): 20.000 objetos en la carpeta del cliente y 20.000 restos de OTROS clientes en `.purga/`: las
//          llamadas al sistema de archivos crecen con lo del cliente (O(1) por objeto) y ninguna toca una entrada ajena de `.purga/`.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

describe("R2-S1 · el padre cambiado por un enlace entre su reverificación y el rename (H-5, límite aceptado)", () => {
  // Caracterización, no requisito: documenta el límite aceptado en «Límites aceptados» (spec 037). Mitigación real: solo el worker
  // escribe en STORAGE_DIR. Si este comportamiento cambia sin actualizar la spec, esta prueba debe fallar.
  it("con escritura en el disco, la carpeta homónima de fuera se mueve a .purga y se vacía; la del cliente queda en el padre original", async () => {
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
    let cambiado = false;
    g.antes.set("rename", (desde) => {
      if (desde !== dir) return;
      g.antes.delete("rename");
      // Ya pasó `igualA(dirname(dir))`: el padre real era el esperado. Ahora se cambia por un enlace (requiere ESCRITURA en `xml/`).
      renameSync(tenant, `${tenant}.orig`);
      symlinkSync(fuera, tenant);
      cambiado = true;
    });

    const s = new LocalStorage(raiz);
    // Comportamiento actual (H-5): la purga no detecta el cambio, termina sin error y cuenta el objeto de fuera.
    await expect(s.eliminarPrefijo(`xml/${t}/${c}/`)).resolves.toBe(1);
    expect(cambiado, "el gancho debe ejecutarse justo antes del rename de la carpeta del cliente").toBe(true);
    expect(existsSync(join(fuera, c)), "H-5: la carpeta homónima de fuera de la raíz se movió a .purga").toBe(false);
    expect(readdirSync(fuera), "H-5: fuera de la raíz solo desaparece la carpeta homónima").toEqual([]);
    expect(readFileSync(join(`${tenant}.orig`, c, "a.xml"), "utf8"), "la carpeta real del cliente no se tocó").toBe("a");
    expect(readdirSync(join(raiz, ".purga")), "lo movido se vació y no quedan restos").toEqual([]);
  });
});

describe("R2-S1b · permisos: sin escritura en STORAGE_DIR no se puede cambiar el padre", () => {
  it(".purga se crea sin permisos para grupo/otros y las carpetas {area}/{tenant} siguen el umask del proceso", async () => {
    const raiz = temporal("adv037-r2-modo-");
    const s = new LocalStorage(raiz);
    const t = randomUUID();
    const c = randomUUID();
    await s.guardar(rutaXml(t, c, randomUUID()), Uint8Array.from([1]));
    await s.eliminarPrefijo(`xml/${t}/${c}/`);
    expect(statSync(join(raiz, ".purga")).mode & 0o077, ".purga accesible para grupo/otros").toBe(0);
    // Caracterización: la implementación no fija el modo de `{area}` ni `{tenant}` (mkdir por defecto = 0o777 & ~umask). Que otros
    // usuarios no puedan cambiar el padre por un enlace depende del umask y de los permisos de STORAGE_DIR en el despliegue.
    const umask = process.umask();
    expect(statSync(join(raiz, "xml")).mode & 0o777).toBe(0o777 & ~umask);
    expect(statSync(join(raiz, "xml", t)).mode & 0o777).toBe(0o777 & ~umask);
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
