// Procesador de `sire.propuesta.importar` (spec 044, A3, P-2, P-8; CA-2, CA-8): el archivo del SIRE que el contador subió en
// «Importar propuesta» de compras. No habla con SUNAT ni usa el token.
//  (1) Parámetros estrictos del catálogo y la ruta del objeto: el estudio y el cliente de la ruta deben ser los del trabajo; si no,
//      `objeto_ajeno` y el objeto NO se lee ni se borra (no es de este cliente).
//  (2) Desde aquí el objeto es del trabajo: se lee y se borra al terminar bien o con un error definitivo (CA-8). Con un error que
//      se reintenta queda para el reintento (H-044-1-4); si el trabajo termina en error (último intento) o el reconciliador lo da
//      por interrumpido, lo borran los ganchos del ejecutor y del reconciliador (`borrarImportacionDescartada`, H-044-1-3).
//  (3) Detección (TXT o ZIP del SIRE de compras) y mapeo con `@contapp/sire-archivo` con el RUC del cliente y el periodo del trabajo.
//  (4) El mismo persistidor y el mismo complemento que la descarga (`persistirPropuesta`), con `fuente = "importacion"`.
// Ningún error, log ni resultado lleva el contenido del archivo: los errores son `ErrorPropuesta` con un `detalle` literal.
import { SIRE_PROPUESTA_IMPORTAR } from "@contapp/queue";
import {
  detectarFormato,
  ErrorDatosSire,
  ErrorPortalSire,
  extraerTxtDeZip,
  leerTxt,
  mapearCompras,
  superaFilasTxt,
  type FilaPropuestaSire,
} from "@contapp/sire-archivo";
import { ArchivoNoEncontradoError, importacionDelCliente, type StorageProvider } from "@contapp/storage";
import { clasificarError } from "@contapp/sunat";
import type { ContextoProcesador } from "../ejecutor.js";
import { ErrorPropuesta, type DetalleErrorPropuesta } from "../persistidores/errores.js";
import { PERSISTIDORES } from "../persistidores/index.js";
import type { PersistidoresLibro } from "../persistidores/tipos.js";
import { persistirPropuesta, TOPE_FILAS, type DepsDescargarPropuesta, type ResultadoDescarga } from "./descargar-propuesta.js";

export interface DepsImportarPropuesta extends Pick<DepsDescargarPropuesta, "db" | "redis" | "prefijo" | "logger"> {
  /** Donde el backend dejó el archivo (`importaciones/{tenant}/{cliente}/{uuid}`). */
  storage: Pick<StorageProvider, "leer" | "eliminar">;
  /** Por defecto, el registro de `../persistidores` (el mismo de la descarga). */
  persistidores?: PersistidoresLibro;
}

function leerParametros(p: unknown) {
  const r = SIRE_PROPUESTA_IMPORTAR.parametros.safeParse(p);
  if (!r.success) throw new ErrorPropuesta("parametros_invalidos");
  return r.data;
}

/** El objeto es del estudio y del cliente del trabajo (la gramática ya la validó el catálogo). */
const esDelTrabajo = (objeto: string, tenantId: string, clienteId: string): boolean =>
  importacionDelCliente(objeto, tenantId, clienteId) !== null;

/** Lo que el despachador sabe de un trabajo que termina sin ejecutarse. */
interface TrabajoDescartado {
  tipo: string;
  tenantId: string;
  clienteId: string | null;
  parametros: unknown;
}

/**
 * CA-8 (decisión del usuario 2026-12-03, en lugar de la caducidad de 24 h): un `sire.propuesta.importar` que termina sin borrar su
 * archivo temporal lo borra aquí: cancelado por el despachador antes de correr (acceso retirado), en error tras el último intento
 * (ejecutor, H-044-1-4) o interrumpido por el reconciliador (worker muerto, H-044-1-3). Solo ese tipo y solo una ruta del mismo
 * estudio y cliente.
 */
export function borrarImportacionDescartada(
  storage: Pick<StorageProvider, "eliminar">,
): (fila: TrabajoDescartado) => Promise<void> {
  return async (fila) => {
    if (fila.tipo !== SIRE_PROPUESTA_IMPORTAR.tipo || fila.clienteId === null) return;
    const objeto = (fila.parametros as { objeto?: unknown } | null)?.objeto;
    const ruta = importacionDelCliente(objeto, fila.tenantId, fila.clienteId);
    if (ruta !== null) await storage.eliminar(ruta);
  };
}

/** Errores del lector del archivo -> `detalle` de la importación (mismos criterios que el backend al validar). */
function traducir(e: unknown): unknown {
  if (e instanceof ErrorDatosSire) {
    const detalle: Partial<Record<ErrorDatosSire["detalle"], DetalleErrorPropuesta>> = {
      respuesta_ajena: "archivo_ajeno",
      fila_invalida: "fila_invalida",
      columna_no_soportada: "columna_sin_equivalente",
    };
    return new ErrorPropuesta(detalle[e.detalle] ?? "archivo_invalido");
  }
  if (e instanceof ErrorPortalSire) return new ErrorPropuesta("archivo_invalido");
  return e;
}

/** TXT o ZIP del SIRE de COMPRAS -> filas del puerto. Cualquier otro formato (ventas, xlsx, CSV, vacío) es `archivo_invalido`. */
function filasDelArchivo(bytes: Uint8Array, esperado: { ruc: string; periodo: string }): FilaPropuestaSire[] {
  try {
    const formato = detectarFormato(bytes);
    const txt = formato === "zip-sire" ? extraerTxtDeZip(bytes) : bytes;
    if ((formato === "zip-sire" ? detectarFormato(txt) : formato) !== "sire-compras") {
      throw new ErrorPropuesta("archivo_invalido");
    }
    // H-044-2-1: el mismo tope (filas y celdas) que el backend, sobre los bytes y antes de que `leerTxt` parta el archivo en celdas.
    if (superaFilasTxt(txt, TOPE_FILAS)) throw new ErrorPropuesta("propuesta_demasiado_grande");
    return mapearCompras(leerTxt(txt), esperado);
  } catch (e) {
    throw traducir(e);
  }
}

/** Es un `Procesador` con el mismo `resultado` que la descarga (013). */
export function importarPropuesta(d: DepsImportarPropuesta): (ctx: ContextoProcesador) => Promise<ResultadoDescarga> {
  const persistidores = d.persistidores ?? PERSISTIDORES;
  return async ({ trabajo: t }) => {
    const { periodo, libro, objeto } = leerParametros(t.parametros);
    if (!esDelTrabajo(objeto, t.tenantId, t.clienteId)) throw new ErrorPropuesta("objeto_ajeno");
    try {
      const persistidor = persistidores[libro];
      if (persistidor === undefined) throw new ErrorPropuesta("libro_no_soportado");
      if (t.creadoPor === null) throw new ErrorPropuesta("usuario_requerido");
      const usuarioId = t.creadoPor;

      let bytes: Uint8Array;
      try {
        bytes = await d.storage.leer(objeto);
      } catch (e) {
        if (e instanceof ArchivoNoEncontradoError) throw new ErrorPropuesta("objeto_no_encontrado");
        throw e;
      }
      const filas = filasDelArchivo(bytes, { ruc: t.ruc, periodo });
      const r = await persistirPropuesta(d, t, { libro, periodo, fuente: "importacion", usuarioId, persistidor, filas });
      await borrar(d, objeto);
      return r;
    } catch (e) {
      // H-044-1-4: un error que el ejecutor reintenta (transitorio: p. ej. la BD se cortó) deja el archivo para el reintento; si era
      // el último intento, lo borra el gancho `alTerminarConError` del ejecutor. Uno definitivo (datos) lo borra aquí.
      if (clasificarError(e).clase !== "transitorio") await borrar(d, objeto);
      throw e;
    }
  };
}

/** CA-8: el archivo temporal no sobrevive al trabajo. Un fallo al borrar no cambia el resultado (la purga del cliente lo cubre). */
const borrar = (d: DepsImportarPropuesta, objeto: string): Promise<void> => d.storage.eliminar(objeto).catch(() => undefined);
