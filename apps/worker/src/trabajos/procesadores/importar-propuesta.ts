// Procesador de `sire.propuesta.importar` (spec 044, A3, P-2, P-8; CA-2, CA-8). STUB de T2: las pruebas de
// `importar-propuesta.int.spec.ts` fallan porque falta la lógica (T4 la implementa).
import type { ContappDb } from "@contapp/db";
import type { StorageProvider } from "@contapp/storage";
import type { ContextoProcesador } from "../ejecutor.js";
import type { RedisEncolado } from "../encolar-xml.js";
import type { LoggerTrabajos } from "../registro.js";
import type { PersistidoresLibro } from "../persistidores/tipos.js";
import type { ResultadoDescarga } from "./descargar-propuesta.js";

export interface DepsImportarPropuesta {
  db: Pick<ContappDb, "withTenant">;
  /** Donde el backend dejó el archivo (`importaciones/{tenant}/{cliente}/{uuid}`). */
  storage: StorageProvider;
  /** Por defecto, el registro de `../persistidores` (el MISMO persistidor de compras que usa la descarga). */
  persistidores?: PersistidoresLibro;
  redis?: RedisEncolado;
  prefijo?: string;
  logger?: LoggerTrabajos;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub de T2
export function importarPropuesta(_d: DepsImportarPropuesta): (ctx: ContextoProcesador) => Promise<ResultadoDescarga> {
  return () => Promise.reject(new Error("importarPropuesta: no implementado (spec 044, T4)"));
}
