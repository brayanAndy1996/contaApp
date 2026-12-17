/**
 * URLs, parámetros y topes fijos del SIRE (plan 041, «Endpoints» y P-8). Los hosts NO se leen del entorno: una variable
 * mal puesta mandaría el token a otro host. Las pruebas cambian solo el origen con `urlsDePrueba` (constructor).
 */
import type { LibroSire } from "../puertos.js";

export const ORIGEN_SEGURIDAD = "https://api-seguridad.sunat.gob.pe";
export const ORIGEN_SIRE = "https://api-sire.sunat.gob.pe";
/** Únicos hosts reales con los que habla el adaptador. */
export const HOSTS_PERMITIDOS: readonly string[] = ["api-seguridad.sunat.gob.pe", "api-sire.sunat.gob.pe"];

export const SCOPE_SIRE = "https://api-sire.sunat.gob.pe";
const BASE_LIBROS = "/v1/contribuyente/migeigv/libros";

/** `client_id` antes de ir a la ruta del token. */
export const GRAMATICA_CLIENT_ID = /^[A-Za-z0-9-]{1,64}$/;
/** Periodo AAAAMM con mes 01–12. */
export const GRAMATICA_PERIODO = /^\d{4}(0[1-9]|1[0-2])$/;
export const GRAMATICA_RUC = /^\d{11}$/;

export function rutaToken(clientId: string): string {
  return `/v1/clientessol/${clientId}/oauth2/token/`;
}

export function rutaExportar(libro: LibroSire, periodo: string): string {
  return libro === "compras"
    ? `${BASE_LIBROS}/rce/propuesta/web/propuesta/${periodo}/exportacioncomprobantepropuesta`
    : `${BASE_LIBROS}/rvie/propuesta/web/propuesta/${periodo}/exportapropuesta`;
}

export const PARAMETROS_EXPORTAR: Readonly<Record<LibroSire, Readonly<Record<string, string>>>> = {
  compras: { codTipoArchivo: "0", codOrigenEnvio: "2" },
  ventas: { codTipoArchivo: "0" },
};

/** 5.51 «Descargar RCE por periodo» (plan P-3): registro de compras ya generado. `perTributario` = periodo pedido. */
export function rutaRegistroPresentado(periodo: string): string {
  return `${BASE_LIBROS}/rce/ajustesposteriores/web/ajustesposteriores/${periodo}/solicitardescarga`;
}

/**
 * `codProceso` de 5.51 (plan P-3, evidencia de la corrida real de contrato, 2026-11-28): 70 es el único que SUNAT acepta
 * (00/01/02 → 422 cod 1026). Nunca otro código ni reintento con otro.
 */
export const COD_PROCESO_REGISTRO = "70";

/**
 * `codMoneda` de 5.51: obligatorio (sin él, 422 cod 1061) pero NO filtra (evidencia de 2 RUC reales, 2026-11-28): con PEN el
 * archivo trae todos los comprobantes, cada uno con su moneda. Una sola solicitud por periodo, siempre con PEN.
 */
export const MONEDA_SOLICITUD_REGISTRO = "PEN";

/** `cod` de SUNAT con el que 5.51 responde «sin datos» al solicitar (422); cualquier otro es `solicitud_rechazada`. */
export const COD_SIN_DATOS_REGISTRO: readonly string[] = ["1070"];

/**
 * Query de 5.51: `lisPeriodos` = `perTributario`; el nombre es `codOrigen`, no `codOrigenEnvio`; `codMoneda` siempre
 * `MONEDA_SOLICITUD_REGISTRO`.
 */
export function parametrosRegistro(periodo: string): Readonly<Record<string, string>> {
  return {
    codTipoArchivo: "0",
    codProceso: COD_PROCESO_REGISTRO,
    codOrigen: "2",
    lisPeriodos: periodo,
    codMoneda: MONEDA_SOLICITUD_REGISTRO,
  };
}

export const RUTA_TICKET = `${BASE_LIBROS}/rvierce/gestionprocesosmasivos/web/masivo/consultaestadotickets`;
export const RUTA_ARCHIVO = `${BASE_LIBROS}/rvierce/gestionprocesosmasivos/web/masivo/archivoreporte`;

export const COD_LIBRO: Readonly<Record<LibroSire, string>> = { compras: "080000", ventas: "140000" };

// ── Presupuestos y topes (P-8, CA-10) ───────────────────────────────────────────────────────────────────────
export const TIMEOUT_TOKEN_MS = 10_000;
export const TIMEOUT_API_MS = 10_000;
export const TIMEOUT_DESCARGA_MS = 60_000;
export const PRESUPUESTO_OPERACION_MS = 90_000;
/** Tope de toda respuesta JSON. */
export const MAX_BYTES_JSON = 1_048_576;
/** Tope del ZIP comprimido (CA-10). */
export const MAX_BYTES_ZIP = 32 * 1_048_576;
/** Vida del ticket pendiente guardado para retomarlo (P-4 c). */
export const TTL_TICKET_MS = 3_600_000;

/** Origen (esquema + host + puerto) de una URL de prueba; descarta ruta, query y credenciales. */
export function origenDe(url: string): string {
  return new URL(url).origin;
}

/** URL completa con los parámetros codificados por `URLSearchParams`. */
export function armarUrl(origen: string, ruta: string, parametros?: Readonly<Record<string, string>>): string {
  if (parametros === undefined) return `${origen}${ruta}`;
  return `${origen}${ruta}?${new URLSearchParams(parametros).toString()}`;
}

// ── Spec 032 · escritura (P-2, P-3, P-7; se confirman en el piloto T22) ──────────────────────────────────────

/** Creación TUS de la subida que reemplaza la propuesta (RCE y RVIE comparten la ruta). */
export const RUTA_UPLOAD_PROPUESTA = `${BASE_LIBROS}/rvierce/receptorpropuesta/web/propuesta/upload`;

/** SUPUESTO (T22): aceptar la propuesta del periodo; `/rce/` compras, `/rvie/` ventas. */
export function rutaAceptarPropuesta(libro: LibroSire, periodo: string): string {
  return libro === "compras"
    ? `${BASE_LIBROS}/rce/propuesta/web/propuesta/${periodo}/aceptapropuesta`
    : `${BASE_LIBROS}/rvie/propuesta/web/propuesta/${periodo}/aceptapropuesta`;
}

/** SUPUESTO (T22): registrar el preliminar del periodo; `/rce/` compras, `/rvie/` ventas. */
export function rutaRegistrarPreliminar(libro: LibroSire, periodo: string): string {
  return libro === "compras"
    ? `${BASE_LIBROS}/rce/preliminar/web/registroslibros/${periodo}/registrapreliminar`
    : `${BASE_LIBROS}/rvie/preliminar/web/registroslibros/${periodo}/registrapreliminar`;
}

/** `codProceso` de los metadatos TUS (P-2): compras 61, ventas 3. */
export const COD_PROCESO_UPLOAD: Readonly<Record<LibroSire, string>> = { compras: "61", ventas: "3" };

/** Libro dentro del nombre oficial (043): RCE 080400, RVIE 140400. */
export const LIBRO_EN_NOMBRE: Readonly<Record<LibroSire, string>> = { compras: "080400", ventas: "140400" };

/** SUPUESTO (T22): `cod` del 422 «debe completar no domiciliados» al registrar el preliminar (CA-9). */
export const COD_NO_DOMICILIADOS: readonly string[] = ["1136"];

/** Ticket de SUNAT: va solo como parámetro de query. */
export const GRAMATICA_TICKET = /^[A-Za-z0-9_-]{1,64}$/;
/** Nombre de archivo plano (reporte o importación): sin rutas, controles ni espacios; «..» se rechaza aparte. */
export const GRAMATICA_NOMBRE_PLANO = /^[A-Za-z0-9._-]{1,200}$/;

export const TIMEOUT_SUBIDA_MS = 120_000;
