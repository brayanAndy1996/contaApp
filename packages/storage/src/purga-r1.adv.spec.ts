// Spec 037 · T15 · ronda adversarial 1 (storage, D-4, CA-5). Ataques a `eliminarPrefijo` y a `crearStoragePurga`:
//   R1-S1  carrera de enlace (TOCTOU): una carpeta ya comprobada con lstat se cambia por un enlace a una carpeta de FUERA de la raíz justo
//          antes de leerla. La purga no debe borrar nada fuera de la raíz (D-4: «sin seguir enlaces (lstat) y dentro de la raíz real»).
//          La carrera se fuerza de forma determinista envolviendo `readdir` de node:fs/promises (el cambio lo hace node:fs síncrono).
//   R1-S2  un enlace DURO dentro del prefijo de A hacia un objeto de B: borrar A no toca el contenido de B.
//   R1-S3  con la misma configuración (`STORAGE=mock`, el valor por defecto del repo), el puerto de purga borra lo que guardó `crearStorage`.
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const carrera = vi.hoisted(() => ({ ruta: "", destino: "" }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const fs = await import("node:fs");
  return {
    ...real,
    readdir: ((ruta: string, ...resto: unknown[]) => {
      if (carrera.ruta !== "" && String(ruta) === carrera.ruta) {
        // El atacante gana la carrera: la carpeta (ya verificada) pasa a ser un enlace a otra fuera de la raíz.
        fs.renameSync(carrera.ruta, `${carrera.ruta}.orig`);
        fs.symlinkSync(carrera.destino, carrera.ruta);
        carrera.ruta = "";
      }
      return (real.readdir as (...a: unknown[]) => Promise<unknown>)(ruta, ...resto);
    }) as typeof real.readdir,
  };
});

import { crearStorage, crearStoragePurga, LocalStorage, prefijosCliente, rutaXml } from "./index.js";

const raices: string[] = [];
afterAll(() => {
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});
afterEach(() => {
  carrera.ruta = "";
  carrera.destino = "";
});
const temporal = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  raices.push(d);
  return d;
};

describe("R1-S1 · carrera de enlace simbólico durante la purga (TOCTOU)", () => {
  it.each([
    ["la carpeta del cliente ({area}/{t}/{c})", ""],
    ["una subcarpeta real dentro del prefijo", "sub"],
  ])("%s cambiada por un enlace a fuera de la raíz tras el lstat: el contenido de fuera queda intacto", async (_n, sub) => {
    const raiz = temporal("adv037-raiz-");
    const fuera = temporal("adv037-fuera-");
    writeFileSync(join(fuera, "ajeno.txt"), "no-se-borra");
    const t = randomUUID();
    const c = randomUUID();
    const prefijo = `xml/${t}/${c}/`;
    const dirCliente = join(raiz, "xml", t, c);
    mkdirSync(join(dirCliente, "sub"), { recursive: true });
    writeFileSync(join(dirCliente, "a.xml"), "a");
    writeFileSync(join(dirCliente, "sub", "b.xml"), "b");

    carrera.ruta = sub === "" ? dirCliente : join(dirCliente, sub);
    carrera.destino = fuera;
    await new LocalStorage(raiz).eliminarPrefijo(prefijo).catch(() => undefined);

    expect(existsSync(join(fuera, "ajeno.txt")), "la purga borró un archivo FUERA de la raíz siguiendo un enlace").toBe(true);
  });
});

describe("R1-S2 · enlace duro hacia un objeto de otro cliente", () => {
  it("borrar el prefijo de A quita el nombre en A y el objeto de B sigue legible con su contenido", async () => {
    const raiz = temporal("adv037-duro-");
    const s = new LocalStorage(raiz);
    const t = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    const rutaB = rutaXml(t, b, randomUUID());
    await s.guardar(rutaB, Uint8Array.from([7, 7, 7]));
    mkdirSync(join(raiz, "xml", t, a), { recursive: true });
    linkSync(join(raiz, rutaB), join(raiz, "xml", t, a, `${randomUUID()}.xml`));

    for (const p of prefijosCliente(t, a)) await s.eliminarPrefijo(p);

    expect(Array.from(await s.leer(rutaB))).toEqual([7, 7, 7]);
    expect(existsSync(join(raiz, "xml", t, a))).toBe(false);
  });
});

describe("R1-S3 · crearStoragePurga con la configuración por defecto (mock)", () => {
  it("borra lo que guardó crearStorage con el mismo entorno (si no, la purga «termina» y se marca con los objetos aún ahí)", async () => {
    const env = { STORAGE: "mock" };
    const s = crearStorage(env);
    const t = randomUUID();
    const c = randomUUID();
    const ruta = rutaXml(t, c, randomUUID());
    await s.guardar(ruta, Uint8Array.from([1]));
    const purga = crearStoragePurga(env);
    let n = 0;
    for (const p of prefijosCliente(t, c)) n += await purga.eliminarPrefijo(p);
    expect(n, "objetos borrados por el puerto de purga").toBe(1);
    await expect(s.leer(ruta)).rejects.toThrow();
  });
});
