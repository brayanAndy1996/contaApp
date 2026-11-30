import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath, rename, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { ArchivoNoEncontradoError, RutaStorageError, StorageIOError } from "./errores.js";
import type { StorageProvider } from "./puerto.js";
import type { StoragePurga } from "./purga.js";
import { validarPrefijoCliente, validarRuta } from "./ruta.js";

function codigoFs(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e
    ? String((e as { code: unknown }).code)
    : undefined;
}

/** Carpeta de la raíz donde la purga mueve la del cliente antes de vaciarla (nunca es una ruta válida de objeto). */
const CARPETA_PURGA = ".purga";

const AUSENTE = new Set(["ENOENT", "ENOTDIR"]);
const esAusente = (e: unknown): boolean => AUSENTE.has(codigoFs(e) ?? "");

/** El resultado de `p`, o `null` si lo que se buscaba ya no existe (otro proceso lo borró); cualquier otro error pasa. */
function siExiste<T>(p: Promise<T>): Promise<T | null> {
  return p.catch((e: unknown) => {
    if (esAusente(e)) return null;
    throw e;
  });
}

/** Los errores propios pasan; cualquier otro (del sistema, con rutas en el mensaje) se reemplaza por uno fijo. */
function sanear(e: unknown): Error {
  if (
    e instanceof RutaStorageError ||
    e instanceof ArchivoNoEncontradoError ||
    e instanceof StorageIOError
  ) {
    return e;
  }
  return new StorageIOError();
}

/**
 * Almacenamiento en disco (`STORAGE=local`, raíz `STORAGE_DIR`). Escritura atómica (temporal + `rename`) y
 * `realpath` en cada acceso: una ruta cuya resolución real sale de la raíz (enlace simbólico) se rechaza.
 * Ningún error incluye rutas ni contenido.
 */
export class LocalStorage implements StorageProvider, StoragePurga {
  constructor(readonly raiz: string = "./storage") {}

  async guardar(ruta: string, bytes: Uint8Array): Promise<void> {
    try {
      validarRuta(ruta);
      await mkdir(this.raiz, { recursive: true });
      const base = await realpath(this.raiz);
      const partes = ruta.split("/");
      const nombre = partes.pop() as string;
      let dir = base;
      for (const parte of partes) {
        dir = await this.entrar(base, dir, parte);
      }
      const destino = join(dir, nombre);
      await this.verificarHoja(base, destino);

      const temporal = join(dir, `.${randomUUID()}.tmp`);
      let creado = false;
      try {
        const f = await open(temporal, "wx", 0o600);
        creado = true;
        try {
          await f.writeFile(bytes);
          await f.sync();
        } finally {
          await f.close();
        }
        await rename(temporal, destino);
      } catch (e) {
        if (creado) await unlink(temporal).catch(() => undefined);
        throw e;
      }
    } catch (e) {
      throw sanear(e);
    }
  }

  async leer(ruta: string): Promise<Uint8Array> {
    try {
      validarRuta(ruta);
      const base = await this.baseExistente();
      const real = await realpath(join(base, ruta));
      if (!real.startsWith(base + sep)) throw new RutaStorageError();
      const f = await open(real, "r");
      try {
        if (!(await f.stat()).isFile()) throw new ArchivoNoEncontradoError();
        return Uint8Array.from(await f.readFile());
      } finally {
        await f.close();
      }
    } catch (e) {
      if (esAusente(e)) throw new ArchivoNoEncontradoError();
      throw sanear(e);
    }
  }

  async eliminar(ruta: string): Promise<void> {
    try {
      validarRuta(ruta);
      let base: string;
      let dir: string;
      try {
        base = await realpath(this.raiz);
        dir = await realpath(join(base, dirname(ruta)));
      } catch (e) {
        if (esAusente(e)) return;
        throw e;
      }
      if (dir !== base && !dir.startsWith(base + sep)) throw new RutaStorageError();
      // `unlink` sobre un enlace quita el enlace, nunca su destino.
      await unlink(join(dir, basename(ruta))).catch((e: unknown) => {
        if (!esAusente(e)) throw e;
      });
    } catch (e) {
      throw sanear(e);
    }
  }

  /**
   * Borra todo bajo `{area}/{tenant}/{cliente}/` sin seguir enlaces simbólicos (D-4). Cada tramo del prefijo se comprueba con
   * `lstat` y un enlace nunca se atraviesa. Contra la carrera entre la comprobación y el uso (T15 H-3), la carpeta del cliente se
   * MUEVE primero (`rename`, atómico, mueve el enlace y no su destino) a un nombre único dentro de `{raíz}/.purga/` y se vacía desde
   * ahí: cada entrada se mira con `lstat`, antes de leer una carpeta y de cada `unlink` se reverifica que su ruta real sigue siendo
   * la esperada (dentro de la raíz) y los enlaces se quitan como enlace, nunca su destino. Lo que un corte deje en `.purga/` de ese
   * mismo prefijo se borra en la llamada siguiente (la purga reintenta hasta terminar).
   */
  async eliminarPrefijo(prefijo: string): Promise<number> {
    try {
      validarPrefijoCliente(prefijo);
      const base = await siExiste(realpath(this.raiz));
      if (base === null) return 0;
      const partes = prefijo.split("/").filter((p) => p !== "");
      let dir = base;
      let existe = true;
      for (const parte of partes) {
        dir = join(dir, parte);
        const st = await siExiste(lstat(dir));
        if (st === null) {
          existe = false;
          break;
        }
        if (st.isSymbolicLink() || !st.isDirectory()) throw new RutaStorageError();
      }
      const nombre = `${partes.join(".")}.`;
      const purga = join(base, CARPETA_PURGA);
      if (existe) {
        await mkdir(purga, { mode: 0o700 }).catch((e: unknown) => {
          if (codigoFs(e) !== "EEXIST") throw e;
        });
      }
      const st = await siExiste(lstat(purga));
      if (st === null) return 0;
      if (st.isSymbolicLink() || !st.isDirectory()) throw new RutaStorageError();
      if (existe) {
        // El padre ({area}/{tenant}) debe seguir siendo el verificado: si alguien lo cambió por un enlace, el rename movería algo de fuera.
        await this.igualA(dirname(dir));
        await siExiste(rename(dir, join(purga, `${nombre}${randomUUID()}`)));
      }
      let n = 0;
      let enlace = false;
      for (const entrada of (await siExiste(readdir(purga))) ?? []) {
        if (!entrada.startsWith(nombre)) continue;
        const ruta = join(purga, entrada);
        const e = await siExiste(lstat(ruta));
        if (e?.isDirectory() === true) {
          n += await this.vaciar(ruta);
          await rmdir(ruta).catch(() => undefined);
        } else if (e !== null) {
          // La carpeta del cliente se cambió por un enlace antes del rename: se quita el enlace (nunca su destino) y es error.
          await this.quitar(purga, ruta);
          enlace = true;
        }
      }
      if (enlace) throw new RutaStorageError();
      return n;
    } catch (e) {
      throw sanear(e);
    }
  }

  /**
   * Borra el contenido de `dir` (carpeta real bajo `.purga/`, ya movida fuera del prefijo). Cada entrada se mira con `lstat`: las
   * carpetas reales se vacían y se quitan; todo lo demás (archivos y enlaces) se quita con `unlink`, que nunca sigue el enlace.
   */
  private async vaciar(dir: string): Promise<number> {
    let n = 0;
    await this.igualA(dir);
    for (const nombre of (await siExiste(readdir(dir))) ?? []) {
      const ruta = join(dir, nombre);
      const st = await siExiste(lstat(ruta));
      if (st?.isDirectory() === true) {
        n += await this.vaciar(ruta);
        await rmdir(ruta).catch(() => undefined);
      } else if (st !== null) {
        await this.quitar(dir, ruta);
        n += 1;
      }
    }
    return n;
  }

  /** `unlink` de `ruta` tras reverificar que su carpeta sigue siendo `dir` (sin enlaces en el camino); ausente no es error. */
  private async quitar(dir: string, ruta: string): Promise<void> {
    await this.igualA(dir);
    await siExiste(unlink(ruta));
  }

  /** La ruta real de `dir` es exactamente `dir` (ningún tramo se cambió por un enlace); si ya no existe, no hay nada que tocar. */
  private async igualA(dir: string): Promise<void> {
    const real = await siExiste(realpath(dir));
    if (real !== null && real !== dir) throw new RutaStorageError();
  }

  private async baseExistente(): Promise<string> {
    return realpath(this.raiz);
  }

  /** Resuelve `dir/parte` (creándolo si falta) y comprueba que su ruta real sigue dentro de `base`. */
  private async entrar(base: string, dir: string, parte: string): Promise<string> {
    const candidato = join(dir, parte);
    try {
      await mkdir(candidato);
    } catch (e) {
      if (codigoFs(e) !== "EEXIST") throw e;
    }
    // Si no resuelve (enlace colgante) tampoco es seguro usarlo.
    const real = await realpath(candidato).catch(() => {
      throw new RutaStorageError();
    });
    if (!real.startsWith(base + sep)) throw new RutaStorageError();
    return real;
  }

  /** Si el destino ya existe como enlace, su destino real debe quedar dentro de `base`. */
  private async verificarHoja(base: string, destino: string): Promise<void> {
    const st = await lstat(destino).catch(() => null);
    if (st === null || !st.isSymbolicLink()) return;
    const real = await realpath(destino).catch(() => {
      throw new RutaStorageError();
    });
    if (!real.startsWith(base + sep)) throw new RutaStorageError();
  }
}
