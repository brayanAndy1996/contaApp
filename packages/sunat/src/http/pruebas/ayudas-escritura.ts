/**
 * Ayudas de las pruebas de la escritura al SIRE (spec 032, T1). Solo pruebas. Solo RUC SINTÉTICOS con dígito verificador
 * válido (módulo 11) y canarios; nada real, nada sale a internet. Las reutilizan T4 (worker) y T19 (E2E).
 */
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import * as errores from "../../errores.js";
import type { LibroSire, TokenSire } from "../../puertos.js";
import { CANARIOS } from "./ayudas-http.js";

export { CANARIOS };
export const PERIODO = "202610";
/** RUC sintético con dígito verificador válido. */
export const RUC = "20700000002";
/** Termina en 6: centinela del mock de la creación TUS (422 de SUNAT con lista de errores → `ErrorEnvioRechazado`, CA-7). */
export const RUC_TERMINA_6 = "20700000096";
/** Terminan en 7 / 8 / 9: centinelas del mock (transitorio / datos / credencial), como 009. */
export const RUC_TERMINA_7 = "20700000037";
export const RUC_TERMINA_8 = "20700000088";
export const RUC_TERMINA_9 = "20700000029";
/** Otro contribuyente (también sintético y válido). */
export const RUC_OTRO = "20600000005";

export const TOKEN: TokenSire = { token: CANARIOS.token, expiraEn: new Date("2026-11-27T16:00:00.000Z") };

/** Libro del NOMBRE del archivo (043, Tabla 13): 080400 RCE, 140400 RVIE. */
export const LIBRO_EN_NOMBRE: Readonly<Record<LibroSire, string>> = { compras: "080400", ventas: "140400" };
/** `codLibro` de los METADATOS TUS (P-2, a confirmar en el piloto): 080000 RCE, 140000 RVIE. */
export const COD_LIBRO_METADATO: Readonly<Record<LibroSire, string>> = { compras: "080000", ventas: "140000" };
/** `codProceso` de los metadatos (P-2): compras 61, ventas 3. */
export const COD_PROCESO_METADATO: Readonly<Record<LibroSire, string>> = { compras: "61", ventas: "3" };

interface OpcionesNombre {
  ruc?: string;
  periodo?: string;
  libro?: LibroSire;
  /** `I` del nombre: 1 con filas, 0 sin operaciones (043 R-3). */
  conOperaciones?: boolean;
}

/** `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2` con `O=1`, `M=1` (sin extensión). */
export function baseNombreOficial(o: OpcionesNombre = {}): string {
  const { ruc = RUC, periodo = PERIODO, libro = "compras", conOperaciones = true } = o;
  return `LE${ruc}${periodo}00${LIBRO_EN_NOMBRE[libro]}02${1}${conOperaciones ? 1 : 0}${1}2`;
}
export const nombreZipOficial = (o: OpcionesNombre = {}): string => `${baseNombreOficial(o)}.zip`;
export const nombreTxtOficial = (o: OpcionesNombre = {}): string => `${baseNombreOficial(o)}.TXT`;

/** Bytes pseudoaleatorios deterministas (LCG): no se comprimen, así el ZIP crece con el tamaño pedido. */
export function bytesDeterministas(n: number, semilla = 12345): Uint8Array {
  const r = new Uint8Array(n);
  let x = semilla >>> 0;
  for (let i = 0; i < n; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    r[i] = x >>> 24;
  }
  return r;
}

/** ZIP oficial con un único `…2.TXT` dentro. `nivel: 0` = almacenado (sin comprimir). */
export function zipOficial(o: OpcionesNombre = {}, contenido: Uint8Array = bytesDeterministas(2048)): Uint8Array {
  return zipSync({ [nombreTxtOficial(o)]: contenido }, { level: 0 });
}

export interface SolicitudReemplazoPrueba {
  ruc: string;
  periodo: string;
  libro: LibroSire;
  nombreArchivo: string;
  zip: Uint8Array;
}

/** Solicitud coherente (RUC, periodo, libro y nombre del archivo van de acuerdo). */
export function solicitudReemplazo(o: OpcionesNombre & { zip?: Uint8Array } = {}): SolicitudReemplazoPrueba {
  const { ruc = RUC, periodo = PERIODO, libro = "compras" } = o;
  return {
    ruc,
    periodo,
    libro,
    nombreArchivo: nombreZipOficial({ ...o, ruc, periodo, libro }),
    zip: o.zip ?? zipOficial({ ...o, ruc, periodo, libro }),
  };
}

export const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** `Upload-Metadata` → pares [clave, valor decodificado] en el orden de la cabecera. Falla si un par está mal formado. */
export function leerMetadatosTus(cabecera: string): Array<[string, string]> {
  return cabecera.split(",").map((par) => {
    const m = /^ ?([A-Za-z][A-Za-z0-9]*) ([A-Za-z0-9+/]+={0,2})$/.exec(par);
    if (m === null) throw new Error(`par de Upload-Metadata mal formado: ${JSON.stringify(par)}`);
    return [m[1]!, Buffer.from(m[2]!, "base64").toString("utf8")];
  });
}

/** Los 9 metadatos que fija la spec 032 (P-2), en el orden del manual. */
export function metadatosEsperados(s: { ruc: string; periodo: string; libro: LibroSire; nombreArchivo: string }): Array<[string, string]> {
  return [
    ["filename", s.nombreArchivo],
    ["filetype", "application/zip"],
    ["numRuc", s.ruc],
    ["perTributario", s.periodo],
    ["codOrigenEnvio", "2"],
    ["codProceso", COD_PROCESO_METADATO[s.libro]],
    ["codTipoCorrelativo", "01"],
    ["nomArchivoImportacion", s.nombreArchivo],
    ["codLibro", COD_LIBRO_METADATO[s.libro]],
  ];
}

type NombreErrorEscritura = "ErrorEnvioIncierto" | "ErrorEnvioRechazado";

/** Clase de `errores.ts`; si aún no existe lanza «no implementado» (rojo por la razón correcta). */
export function claseEscritura(nombre: NombreErrorEscritura): new (...a: never[]) => Error {
  const c = (errores as unknown as Record<string, unknown>)[nombre];
  if (typeof c !== "function") throw new Error(`no implementado: errores.${nombre}`);
  return c as new (...a: never[]) => Error;
}

export interface ErrorSunatEnvio {
  cod: string;
  mensaje: string;
}

/** Texto de control (incluye NUL, saltos de línea y tabulaciones) que no puede sobrevivir a la sanitización (R-8). */
export const TEXTO_DE_CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
