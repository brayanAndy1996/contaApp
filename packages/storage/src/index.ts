// @contapp/storage (spec 016): puerto StorageProvider y sus implementaciones mock y local.
import { ConfiguracionStorageError } from "./errores.js";
import { LocalStorage } from "./local.js";
import { MockStorage } from "./mock.js";
import type { StorageProvider } from "./puerto.js";
import type { StoragePurga } from "./purga.js";

export type { StorageProvider } from "./puerto.js";
export type { StoragePurga } from "./purga.js";
export {
  ArchivoAlteradoError,
  ArchivoNoEncontradoError,
  ConfiguracionStorageError,
  RutaStorageError,
  StorageIOError,
} from "./errores.js";
export {
  importacionDelCliente,
  prefijosCliente,
  rutaArchivo,
  rutaBuzon,
  rutaImportacion,
  rutaReporteEnvio,
  rutaXml,
  validarRuta,
} from "./ruta.js";
export { leerVerificado, sha256Hex } from "./hash.js";
export { MockStorage } from "./mock.js";
export { LocalStorage } from "./local.js";

/** Lo mínimo del log que usa la guarda (el `Logger` de Nest lo cumple). */
export interface LoggerStorage {
  warn(mensaje: string): void;
}

type Entorno = Record<string, string | undefined>;

/**
 * Un solo `MockStorage` por objeto de entorno (T15 H-4): `crearStorage(env)` y `crearStoragePurga(env)` con el MISMO `env` comparten
 * el almacén en memoria, así la purga borra lo que se guardó (con `local` el disco ya es el mismo). `WeakMap`: no retiene el entorno.
 */
const mocks = new WeakMap<Entorno, MockStorage>();

/**
 * Crea el almacenamiento del entorno: `STORAGE=mock|local` (ausente = `mock`, uno por objeto `env`), raíz `STORAGE_DIR` (por defecto
 * `./storage`). Con `NODE_ENV=production` y `mock` falla salvo `PERMITIR_ADAPTADORES_MOCK=1` (entonces avisa).
 * Los errores nombran la variable y nunca imprimen su valor.
 */
export function crearStorage(env: Entorno, logger?: LoggerStorage): StorageProvider {
  const valor = env.STORAGE ?? "mock";
  if (valor === "local") {
    const dir = env.STORAGE_DIR;
    return new LocalStorage(dir === undefined || dir === "" ? "./storage" : dir);
  }
  if (valor !== "mock") {
    throw new ConfiguracionStorageError("Valor no soportado para STORAGE (use mock o local)", "STORAGE");
  }
  if (env.NODE_ENV === "production") {
    if (env.PERMITIR_ADAPTADORES_MOCK !== "1") {
      throw new ConfiguracionStorageError(
        "STORAGE=mock con NODE_ENV=production. Configure STORAGE=local o fije PERMITIR_ADAPTADORES_MOCK=1.",
        "STORAGE",
      );
    }
    logger?.warn("STORAGE en mock en producción (PERMITIR_ADAPTADORES_MOCK=1)");
  }
  let mock = mocks.get(env);
  if (mock === undefined) {
    mock = new MockStorage();
    mocks.set(env, mock);
  }
  return mock;
}

/**
 * Puerto de purga del entorno (spec 037): misma elección y mismas guardas que `crearStorage` (`STORAGE`, `STORAGE_DIR`).
 * Con `STORAGE=mock` es el MISMO `MockStorage` que devuelve `crearStorage` con ese objeto de entorno; en producción se usa `local`.
 */
export function crearStoragePurga(env: Entorno, logger?: LoggerStorage): StoragePurga {
  return crearStorage(env, logger) as StorageProvider & StoragePurga;
}
