// Spec 037 · T1 (rojo). Puerto `StoragePurga` (plan 037, Contratos: Storage; D-4; CA-3, CA-5, CA-6). Contrato fijado por estas pruebas:
//  - packages/storage/src/purga.ts: `interface StoragePurga { eliminarPrefijo(prefijo: string): Promise<number> }`, SEPARADO de `StorageProvider`
//    (un método obligatorio nuevo rompería los dobles ajenos). `LocalStorage` y `MockStorage` lo implementan; `crearStoragePurga(env)` (index.ts)
//    elige igual que `crearStorage`.
//  - ruta.ts: `prefijosCliente(tenantId, clienteId)` -> los 3 prefijos `archivos|xml|buzon/{t}/{c}/` (uuid en minúsculas, si no `RutaStorageError`).
//  - `eliminarPrefijo` solo acepta `^(archivos|xml|buzon)/<uuid>/<uuid>/$`: sin `..`, sin `%2e`, sin absolutos, sin prefijos de tenant, sin rutas
//    de objeto; cualquier otra cosa -> `RutaStorageError` SIN borrar nada y sin repetir el valor recibido en el mensaje. Devuelve cuántos objetos
//    borró (0 si no hay nada: idempotente). Local no sigue enlaces simbólicos (lstat) ni sale de la raíz real: un enlace fuera de la raíz -> error y
//    el destino queda intacto. Mock y Local cumplen el mismo contrato.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as storage from "./index.js";
import { ArchivoNoEncontradoError, ConfiguracionStorageError, LocalStorage, MockStorage, RutaStorageError, rutaArchivo, rutaBuzon, rutaXml } from "./index.js";
import type { StorageProvider } from "./puerto.js";

/** Forma del puerto nuevo (la interfaz `StoragePurga` aún no existe: se declara aquí para que la prueba compile). */
interface Purga {
  eliminarPrefijo(prefijo: string): Promise<number>;
}
type Fabrica = () => { s: StorageProvider & Purga; raiz?: string };

const raices: string[] = [];
afterAll(() => {
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});
const dirTemporal = (): string => {
  const d = mkdtempSync(join(tmpdir(), "storage-purga-"));
  raices.push(d);
  return d;
};

const fabricas: ReadonlyArray<[string, Fabrica]> = [
  ["MockStorage", () => ({ s: new MockStorage() as unknown as StorageProvider & Purga })],
  [
    "LocalStorage",
    () => {
      const raiz = dirTemporal();
      return { s: new LocalStorage(raiz) as unknown as StorageProvider & Purga, raiz };
    },
  ],
];

const bytes = (n: number): Uint8Array => Uint8Array.from([n, n + 1]);
const existe = async (s: StorageProvider, ruta: string): Promise<boolean> => {
  try {
    await s.leer(ruta);
    return true;
  } catch (e) {
    if (e instanceof ArchivoNoEncontradoError) return false;
    throw e;
  }
};

/** Siembra los tres prefijos de un cliente: 2 xml, 1 archivo, 3 objetos de buzón (6 en total). */
async function sembrar(s: StorageProvider, t: string, c: string): Promise<string[]> {
  const rutas = [
    rutaXml(t, c, randomUUID()),
    rutaXml(t, c, randomUUID()),
    rutaArchivo(t, c, randomUUID()),
    rutaBuzon(t, c, randomUUID(), "pdf"),
    rutaBuzon(t, c, randomUUID(), "xml"),
    rutaBuzon(t, c, randomUUID(), "txt"),
  ];
  for (const [i, r] of rutas.entries()) await s.guardar(r, bytes(i));
  return rutas;
}

// `prefijosCliente` y `crearStoragePurga` aún no existen: se piden por nombre para que el archivo compile y falle con «no es una función».
const prefijosCliente = (t: string, c: string): string[] => {
  const f = (storage as unknown as Record<string, unknown>).prefijosCliente;
  if (typeof f !== "function") throw new Error("prefijosCliente no está exportado por @contapp/storage");
  return (f as (t: string, c: string) => string[])(t, c);
};
const crearStoragePurga = (env: Record<string, string | undefined>): Purga => {
  const f = (storage as unknown as Record<string, unknown>).crearStoragePurga;
  if (typeof f !== "function") throw new Error("crearStoragePurga no está exportado por @contapp/storage");
  return (f as (e: Record<string, string | undefined>) => Purga)(env);
};

describe("prefijosCliente", () => {
  it("devuelve los prefijos archivos|xml|buzon|importaciones|envios/{tenant}/{cliente}/", () => {
    const t = randomUUID();
    const c = randomUUID();
    expect([...prefijosCliente(t, c)].sort()).toEqual([
      `archivos/${t}/${c}/`,
      `buzon/${t}/${c}/`,
      `envios/${t}/${c}/`, // 032 (D-10)
      `importaciones/${t}/${c}/`, // 044
      `xml/${t}/${c}/`,
    ]);
  });

  it("los prefijos son prefijo de las rutas reales del cliente y no de las de otro cliente", () => {
    const t = randomUUID();
    const c = randomUUID();
    const otro = randomUUID();
    const [p1, p2, p3] = [
      rutaXml(t, c, randomUUID()),
      rutaArchivo(t, c, randomUUID()),
      rutaBuzon(t, c, randomUUID(), "pdf"),
    ];
    const prefijos = prefijosCliente(t, c);
    for (const r of [p1, p2, p3]) expect(prefijos.some((p) => r.startsWith(p))).toBe(true);
    for (const r of [rutaXml(t, otro, randomUUID()), rutaXml(otro, c, randomUUID())]) expect(prefijos.some((p) => r.startsWith(p))).toBe(false);
  });

  it.each([
    ["tenant vacío", "", randomUUID()],
    ["cliente vacío", randomUUID(), ""],
    ["tenant con ..", "..", randomUUID()],
    ["cliente con ruta", randomUUID(), `${randomUUID()}/../x`],
    ["uuid en mayúsculas", randomUUID().toUpperCase(), randomUUID()],
    ["no uuid", "tenant", "cliente"],
    ["con %2e", "%2e%2e", randomUUID()],
  ])("rechaza %s con RutaStorageError", (_c, t, c) => {
    expect(() => prefijosCliente(t, c)).toThrow(RutaStorageError);
  });
});

describe.each(fabricas)("%s · contrato StoragePurga", (_nombre, crear) => {
  it("tiene eliminarPrefijo", () => {
    expect(typeof crear().s.eliminarPrefijo).toBe("function");
  });

  it("borra los 3 prefijos de A, devuelve el conteo y deja intactos a B (mismo estudio) y a C (otro estudio)", async () => {
    const { s } = crear();
    const e = randomUUID();
    const f = randomUUID();
    const a = randomUUID();
    const b = randomUUID();
    const c = randomUUID();
    const deA = await sembrar(s, e, a);
    const deB = await sembrar(s, e, b);
    const deC = await sembrar(s, f, c);
    const conteos: number[] = [];
    for (const p of prefijosCliente(e, a)) conteos.push(await s.eliminarPrefijo(p));
    expect(conteos.reduce((x, y) => x + y, 0)).toBe(deA.length);
    expect([...conteos].sort()).toEqual([0, 0, 1, 2, 3]); // 044 y 032 (D-10): el 4.º (importaciones) y el 5.º (envios) están vacíos aquí
    for (const r of deA) expect(await existe(s, r)).toBe(false);
    for (const r of [...deB, ...deC]) expect(await existe(s, r)).toBe(true);
    // El contenido de B y C no cambia.
    expect(Array.from(await s.leer(deB[0]!))).toEqual(Array.from(bytes(0)));
    expect(Array.from(await s.leer(deC[5]!))).toEqual(Array.from(bytes(5)));
  });

  it("es idempotente: repetir devuelve 0 y no falla", async () => {
    const { s } = crear();
    const e = randomUUID();
    const a = randomUUID();
    await sembrar(s, e, a);
    for (const p of prefijosCliente(e, a)) await s.eliminarPrefijo(p);
    for (const p of prefijosCliente(e, a)) expect(await s.eliminarPrefijo(p)).toBe(0);
  });

  it("un cliente sin objetos (o un estudio que nunca guardó) devuelve 0 en los 3 prefijos", async () => {
    const { s } = crear();
    for (const p of prefijosCliente(randomUUID(), randomUUID())) expect(await s.eliminarPrefijo(p)).toBe(0);
  });

  it("un objeto tardío (guardado después de purgar) vuelve a borrarse en la siguiente purga", async () => {
    const { s } = crear();
    const e = randomUUID();
    const a = randomUUID();
    await sembrar(s, e, a);
    const prefijos = prefijosCliente(e, a);
    for (const p of prefijos) await s.eliminarPrefijo(p);
    const tardio = rutaXml(e, a, randomUUID());
    await s.guardar(tardio, bytes(9));
    expect(await existe(s, tardio)).toBe(true);
    let total = 0;
    for (const p of prefijos) total += await s.eliminarPrefijo(p);
    expect(total).toBe(1);
    expect(await existe(s, tardio)).toBe(false);
  });

  it("borrar un prefijo no toca los otros dos del mismo cliente", async () => {
    const { s } = crear();
    const e = randomUUID();
    const a = randomUUID();
    const rutas = await sembrar(s, e, a);
    expect(await s.eliminarPrefijo(`xml/${e}/${a}/`)).toBe(2);
    expect(await existe(s, rutas[0]!)).toBe(false);
    expect(await existe(s, rutas[1]!)).toBe(false);
    for (const r of rutas.slice(2)) expect(await existe(s, r)).toBe(true);
  });

  it("un cliente cuyo uuid es prefijo textual de otro no arrastra al otro", async () => {
    const { s } = crear();
    const e = randomUUID();
    const a = randomUUID();
    // Otro cliente del mismo estudio cuyo primer segmento comparte los 35 primeros caracteres de A: el prefijo termina en «/», así que no coincide.
    const parecido = `${a.slice(0, 35)}${a.endsWith("0") ? "1" : "0"}`;
    const deA = await sembrar(s, e, a);
    const deParecido = await sembrar(s, e, parecido);
    for (const p of prefijosCliente(e, a)) await s.eliminarPrefijo(p);
    for (const r of deA) expect(await existe(s, r)).toBe(false);
    for (const r of deParecido) expect(await existe(s, r)).toBe(true);
  });

  describe("prefijos inválidos: error sin borrar nada", () => {
    const t = randomUUID();
    const c = randomUUID();
    const invalidos: ReadonlyArray<[string, string]> = [
      ["vacío", ""],
      ["solo el área", "xml/"],
      ["solo el área sin barra", "xml"],
      ["área y tenant (borraría todo el estudio)", `xml/${t}/`],
      ["área y tenant sin barra final", `xml/${t}`],
      ["sin barra final", `xml/${t}/${c}`],
      ["con un segmento de más", `xml/${t}/${c}/sub/`],
      ["la ruta de un objeto", `xml/${t}/${c}/${randomUUID()}.xml`],
      ["la ruta de un archivo zip", `archivos/${t}/${c}/${randomUUID()}.zip`],
      ["área desconocida", `otro/${t}/${c}/`],
      ["área en mayúsculas", `XML/${t}/${c}/`],
      ["uuid en mayúsculas", `xml/${t.toUpperCase()}/${c}/`],
      ["comodín", `xml/${t}/*/`],
      ["con ..", `xml/${t}/../${c}/`],
      ["con .. al inicio", `../xml/${t}/${c}/`],
      ["con .. al final", `xml/${t}/${c}/../`],
      ["con . intermedio", `xml/./${t}/${c}/`],
      ["con %2e%2e", `xml/${t}/%2e%2e/`],
      ["con %2E%2E y cliente", `xml/%2E%2E/${c}/`],
      ["con %2f", `xml/${t}%2f${c}/`],
      ["absoluta", `/xml/${t}/${c}/`],
      ["absoluta fuera de la raíz", "/etc/"],
      ["absoluta con la raíz", `/tmp/xml/${t}/${c}/`],
      ["con barra doble", `xml//${t}/${c}/`],
      ["con barra invertida", `xml\\${t}\\${c}\\`],
      ["con NUL", `xml/${t}/${c}/\0`],
      ["con espacio final", `xml/${t}/${c}/ `],
      ["con salto de línea final", `xml/${t}/${c}/\n`],
      ["con prefijo repetido", `xml/${t}/${c}/xml/${t}/${c}/`],
      ["la raíz", "."],
      ["con esquema de URL", `file:///xml/${t}/${c}/`],
    ];

    it.each(invalidos)("rechaza %s con RutaStorageError y sin repetir el valor", async (_c, prefijo) => {
      const { s } = crear();
      const rutas = await sembrar(s, t, c);
      const otras = await sembrar(s, t, randomUUID());
      const error = await s.eliminarPrefijo(prefijo).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RutaStorageError);
      expect((error as Error).message).not.toContain(t);
      expect((error as Error).message).not.toContain(c);
      for (const r of [...rutas, ...otras]) expect(await existe(s, r)).toBe(true);
    });

    it("rechaza valores que no son texto", async () => {
      const { s } = crear();
      const rutas = await sembrar(s, t, c);
      for (const v of [undefined, null, 5, {}, [`xml/${t}/${c}/`]]) {
        await expect(s.eliminarPrefijo(v as unknown as string)).rejects.toBeInstanceOf(RutaStorageError);
      }
      for (const r of rutas) expect(await existe(s, r)).toBe(true);
    });
  });
});

describe("LocalStorage · purga sin seguir enlaces ni salir de la raíz", () => {
  const preparar = () => {
    const raiz = dirTemporal();
    const fuera = dirTemporal();
    const objetivo = join(fuera, "no-borrar.txt");
    writeFileSync(objetivo, "intacto");
    mkdirSync(join(fuera, "sub"));
    const objetivoSub = join(fuera, "sub", "tambien.txt");
    writeFileSync(objetivoSub, "intacto");
    return { s: new LocalStorage(raiz) as unknown as StorageProvider & Purga, raiz, fuera, objetivo, objetivoSub };
  };
  const intacto = (p: string): boolean => existsSync(p) && readFileSync(p, "utf8") === "intacto";

  it("el directorio {area}/{tenant}/{cliente} es un enlace a una carpeta fuera de la raíz: error y el destino queda intacto", async () => {
    const { s, raiz, fuera, objetivo, objetivoSub } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t), { recursive: true });
    symlinkSync(fuera, join(raiz, "xml", t, c));
    await expect(s.eliminarPrefijo(`xml/${t}/${c}/`)).rejects.toThrow();
    expect(intacto(objetivo)).toBe(true);
    expect(intacto(objetivoSub)).toBe(true);
  });

  it("el directorio del tenant es un enlace a una carpeta fuera de la raíz: error y el destino queda intacto", async () => {
    const { s, raiz, fuera, objetivo, objetivoSub } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "buzon"), { recursive: true });
    symlinkSync(fuera, join(raiz, "buzon", t));
    mkdirSync(join(fuera, c));
    writeFileSync(join(fuera, c, "x.txt"), "intacto");
    await expect(s.eliminarPrefijo(`buzon/${t}/${c}/`)).rejects.toThrow();
    expect(intacto(objetivo)).toBe(true);
    expect(intacto(objetivoSub)).toBe(true);
    expect(intacto(join(fuera, c, "x.txt"))).toBe(true);
  });

  it("el área es un enlace a una carpeta fuera de la raíz: error y el destino queda intacto", async () => {
    const { s, raiz, fuera, objetivo } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    symlinkSync(fuera, join(raiz, "archivos"));
    mkdirSync(join(fuera, t, c), { recursive: true });
    writeFileSync(join(fuera, t, c, "x.zip"), "intacto");
    await expect(s.eliminarPrefijo(`archivos/${t}/${c}/`)).rejects.toThrow();
    expect(intacto(objetivo)).toBe(true);
    expect(intacto(join(fuera, t, c, "x.zip"))).toBe(true);
  });

  it("un enlace a un archivo de fuera dentro del prefijo: nunca se borra el destino (se quita el enlace o se rechaza)", async () => {
    const { s, raiz, objetivo } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t, c), { recursive: true });
    symlinkSync(objetivo, join(raiz, "xml", t, c, `${randomUUID()}.xml`));
    await s.eliminarPrefijo(`xml/${t}/${c}/`).catch(() => undefined);
    expect(intacto(objetivo)).toBe(true);
  });

  it("un enlace a una carpeta de fuera dentro del prefijo: nunca se entra ni se borra su contenido", async () => {
    const { s, raiz, fuera, objetivo, objetivoSub } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t, c), { recursive: true });
    symlinkSync(fuera, join(raiz, "xml", t, c, "enlace"));
    await s.eliminarPrefijo(`xml/${t}/${c}/`).catch(() => undefined);
    expect(intacto(objetivo)).toBe(true);
    expect(intacto(objetivoSub)).toBe(true);
  });

  it("un enlace a otro cliente de la misma raíz no arrastra al otro cliente", async () => {
    const { s, raiz } = preparar();
    const t = randomUUID();
    const a = randomUUID();
    const b = randomUUID();
    const deB = await sembrar(s, t, b);
    mkdirSync(join(raiz, "xml", t, a), { recursive: true });
    symlinkSync(join(raiz, "xml", t, b), join(raiz, "xml", t, a, "hacia-b"));
    await s.eliminarPrefijo(`xml/${t}/${a}/`).catch(() => undefined);
    for (const r of deB) expect(await existe(s, r)).toBe(true);
  });

  it("el error de un enlace no incluye rutas de la raíz ni del destino", async () => {
    const { s, raiz, fuera } = preparar();
    const t = randomUUID();
    const c = randomUUID();
    mkdirSync(join(raiz, "xml", t), { recursive: true });
    symlinkSync(fuera, join(raiz, "xml", t, c));
    const error = (await s.eliminarPrefijo(`xml/${t}/${c}/`).then(
      () => undefined,
      (e: unknown) => e,
    )) as Error | undefined;
    expect(error).toBeInstanceOf(Error);
    for (const secreto of [raiz, fuera, t, c]) expect(error!.message).not.toContain(secreto);
  });

  it("una raíz que aún no existe devuelve 0", async () => {
    const base = dirTemporal();
    const s = new LocalStorage(join(base, "no-existe-aun")) as unknown as Purga;
    for (const p of prefijosCliente(randomUUID(), randomUUID())) expect(await s.eliminarPrefijo(p)).toBe(0);
  });
});

describe("crearStoragePurga", () => {
  it("sin STORAGE o STORAGE=mock devuelve un puerto con eliminarPrefijo que borra del mock", async () => {
    const p = crearStoragePurga({});
    expect(typeof p.eliminarPrefijo).toBe("function");
    expect(await p.eliminarPrefijo(`xml/${randomUUID()}/${randomUUID()}/`)).toBe(0);
    expect(typeof crearStoragePurga({ STORAGE: "mock" }).eliminarPrefijo).toBe("function");
  });

  it("STORAGE=local usa STORAGE_DIR como raíz: borra lo que guardó crearStorage con la misma configuración", async () => {
    const dir = dirTemporal();
    const env = { STORAGE: "local", STORAGE_DIR: dir };
    const s = storage.crearStorage(env);
    const t = randomUUID();
    const c = randomUUID();
    const rutas = await sembrar(s, t, c);
    const p = crearStoragePurga(env);
    let total = 0;
    for (const prefijo of prefijosCliente(t, c)) total += await p.eliminarPrefijo(prefijo);
    expect(total).toBe(rutas.length);
    for (const r of rutas) expect(existsSync(join(dir, r))).toBe(false);
  });

  it("un valor no soportado falla nombrando la variable y sin imprimir el valor", () => {
    let error: unknown;
    try {
      crearStoragePurga({ STORAGE: "s3-secreto" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfiguracionStorageError);
    const err = error as ConfiguracionStorageError;
    expect(err.variable).toBe("STORAGE");
    expect(err.message).not.toContain("s3-secreto");
  });

  it("mock en producción falla salvo PERMITIR_ADAPTADORES_MOCK=1, igual que crearStorage", () => {
    expect(() => crearStoragePurga({ STORAGE: "mock", NODE_ENV: "production" })).toThrow(ConfiguracionStorageError);
    expect(() => crearStoragePurga({ STORAGE: "mock", NODE_ENV: "production", PERMITIR_ADAPTADORES_MOCK: "1" })).not.toThrow();
  });
});
