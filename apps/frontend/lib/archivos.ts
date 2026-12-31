import {
  previoArchivoSchema,
  versionArchivoSchema,
  type GenerarArchivo,
  type PrevioArchivoDto,
  type VersionArchivoDto,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { api } from "./api";
import { obtenerSesion } from "./sesion";

// Cliente HTTP y textos del panel «Generar archivo» (spec 012b, T14; D1, D2, D5, D9, P-2, P-4, P-7, P-10).
// Habla con `/clientes/:clienteId/periodos/:periodo/{compras|ventas}/archivos`. Toda respuesta se valida con
// los esquemas de `@contapp/shared`: si no calza, error genérico y nada a medias. Los montos son SIEMPRE
// cadenas del servidor; aquí no se calculan (se muestran con `conMiles` de `montos-compras.ts`).

export type { GenerarArchivo, PrevioArchivoDto, VersionArchivoDto };

export type LibroArchivo = "compras" | "ventas";

export const PERMISO_VER_ARCHIVOS = "clientes.ver";
export const PERMISO_GENERAR_ARCHIVO = "sire.aprobar_generar";

export const MENSAJES_ARCHIVO = {
  abrir: "Generar archivo",
  cerrar: "Cerrar",
  titulo: "Generar archivo",
  subtitulo: (libro: LibroArchivo) =>
    libro === "compras"
      ? "Archivo TXT del Registro de Compras Electrónico (RCE) para el SIRE"
      : "Archivo TXT del Registro de Ventas e Ingresos Electrónico (RVIE) para el SIRE",
  cargando: "Cargando el previo…",
  errorCarga: "No se pudo cargar el previo del archivo.",
  reintentar: "Reintentar",
  provisional: "Provisional: no subir a SUNAT",
  provisionalAyuda:
    "El formato del archivo aún no es el oficial de SUNAT. Sirve para revisar, no para presentar.",
  generable: "El archivo está listo para generarse.",
  noGenerable: "El archivo no se puede generar todavía.",
  /** Spec 059 (C13, R-4): con el periodo `enviado` no hay nada pendiente; reemplaza a `noGenerable` y su motivo. */
  periodoEnviado: "El periodo ya se envió a SUNAT. Reábrelo solo si necesitas generar otra versión.",
  motivos: {
    prevalidacion_fallida: "Hay errores por corregir antes de generar.",
    formato_no_oficial: "El formato del archivo aún no es el oficial de SUNAT.",
    periodo_generado: "El periodo ya está generado: reábrelo para generar de nuevo.",
    cliente_archivado: "El cliente está archivado y es de solo lectura.",
  },
  tituloErrores: "Errores",
  sinErrores: "Sin errores.",
  ubicarFila: "Ubicar en la grilla",
  ubicarComprobante: (comprobante: string) => `Ubicar en la grilla el comprobante ${comprobante}`,
  diferencia: (monto: string) => `Diferencia: ${monto}`,
  erroresOmitidos: (n: number) =>
    n === 1 ? "Y 1 error más que no se muestra." : `Y ${n} errores más que no se muestran.`,
  erroresVentasAyuda:
    "Corrige los montos en la grilla (menú «Más») o excluye la venta con un motivo. Una venta en USD se corrige escribiendo los montos en soles y necesita tipo de cambio; si está «Por confirmar», confírmala primero.",
  excluir: "Excluir",
  excluirComprobante: (comprobante: string) => `Excluir la venta ${comprobante}`,
  excluirVenta: (comprobante: string) => `Excluir la venta ${comprobante}`,
  tituloExcluidas: "Ventas excluidas",
  excluidasAyuda:
    "Estas ventas no irán en el archivo: SUNAT puede ver un salto en la numeración. Restaurarlas las vuelve a validar.",
  excluidaMotivo: (motivo: string) => `Motivo: ${motivo}`,
  restaurar: "Restaurar",
  restaurarVenta: (comprobante: string) => `Restaurar la venta ${comprobante}`,
  excluidasOmitidas: (n: number) =>
    n === 1 ? "Y 1 venta excluida más que no se muestra." : `Y ${n} ventas excluidas más que no se muestran.`,
  tituloAvisos: "Avisos",
  avisosNoImpiden: "Los avisos no impiden generar el archivo.",
  avisosOmitidos: (n: number) =>
    n === 1 ? "Y 1 aviso más que no se muestra." : `Y ${n} avisos más que no se muestran.`,
  tituloResumen: "Resumen de cambios del archivo",
  modificadas: "Modificadas",
  excluidas: "Excluidas",
  agregadas: "Agregadas",
  impactoIgv: "Impacto en el IGV",
  impactoDestino: {
    DG: "DG",
    DGNG: "DGNG",
    DNG: "DNG",
    total: "Total",
  },
  sinConvertir: (n: number) =>
    n === 1
      ? "1 fila en USD no se incluye en el impacto: falta su tipo de cambio."
      : `${n} filas en USD no se incluyen en el impacto: falta su tipo de cambio.`,
  formato: (id: string, version: string) => `Formato ${id} · versión ${version}`,
  generar: "Generar",
  generando: "Generando…",
  generacionEnCola: (n: number) => `En cola · posición ${n}`,
  generacionEnColaSinPosicion: "En cola",
  generacionEjecutando: "Generando el archivo…",
  verTrabajos: "Ver trabajos",
  generacionCompletada: "Archivo generado.",
  generacionCancelada: "La generación se canceló.",
  generacionFallida:
    "No se pudo generar el archivo. Se recargó el previo: revisa su estado.",
  seRecargo: "Se recargó el previo: revísalo y vuelve a generar.",
  sinPermisoGenerar: "No tienes permiso para generar el archivo.",
  tituloVersiones: "Versiones generadas",
  sinVersiones: "Aún no se generó ningún archivo de este periodo.",
  version: (n: number) => `Versión ${n}`,
  generadoEn: (fecha: string) => `Generado el ${fecha}`,
  generadoPor: "por",
  sha256Zip: "SHA-256 del ZIP",
  lineas: (n: number) => (n === 1 ? "1 línea" : `${n} líneas`),
  descargar: "Descargar",
  descargarVersion: (n: number) => `Descargar la versión ${n}`,
  descargando: "Descargando…",
  errorDescarga: "No se pudo descargar el archivo.",
  reabiertoTrasUltima: "Reabierto después de la última versión",
  /** Spec 072: avisos de un archivo generado antes de guardar los montos en soles, según dónde se muestran. */
  avisosMoneda: {
    version: {
      agregadasEnDolares:
        "Este archivo puede llevar compras que agregaste en dólares sin pasar a soles. Confirma los montos en Compras y genera el archivo de nuevo. Si ya lo subiste a SUNAT, revisa ese periodo.",
      impactoInexacto:
        "El impacto en el IGV calculado con este archivo puede estar mal por las compras en dólares. Antes de declarar, revisa el IGV en el resumen de Compras.",
    },
    confirmarEnvio: {
      agregadasEnDolares:
        "Antes de enviar: este archivo puede llevar compras que agregaste en dólares sin pasar a soles. Cancela, confirma los montos en Compras y genera el archivo de nuevo.",
      impactoInexacto:
        "El impacto en el IGV de este resumen puede estar mal por las compras en dólares. Antes de enviar, compáralo con el resumen de Compras.",
    },
    envio: {
      agregadasEnDolares:
        "El archivo de este envío puede llevar compras que agregaste en dólares sin pasar a soles. Confirma los montos en Compras; si estaban mal, genera y envía el archivo de nuevo.",
      impactoInexacto:
        "El impacto en el IGV de este envío puede estar mal por las compras en dólares. Antes de declarar, revisa el IGV en el resumen de Compras.",
    },
  },
  /** Spec 072, corte 2: los mismos avisos en ventas (`avisosMonedaDe`). */
  avisosMonedaVentas: {
    version: {
      agregadasEnDolares:
        "Este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas y genera el archivo de nuevo. Si ya lo subiste a SUNAT, revisa ese periodo.",
      impactoInexacto:
        "El impacto en el IGV calculado con este archivo puede estar mal por las ventas en dólares. Antes de declarar, revisa el IGV en el resumen de Ventas.",
    },
    confirmarEnvio: {
      agregadasEnDolares:
        "Antes de enviar: este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Cancela, confirma los montos en Ventas y genera el archivo de nuevo.",
      impactoInexacto:
        "El impacto en el IGV de este resumen puede estar mal por las ventas en dólares. Antes de enviar, compáralo con el resumen de Ventas.",
    },
    envio: {
      agregadasEnDolares:
        "El archivo de este envío puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas; si estaban mal, genera y envía el archivo de nuevo.",
      impactoInexacto:
        "El impacto en el IGV de este envío puede estar mal por las ventas en dólares. Antes de declarar, revisa el IGV en el resumen de Ventas.",
    },
  },
  /** Spec 072: en ventas no hay filtro de «por confirmar»; se buscan por la marca. */
  ayudaMontosPorConfirmarVentas:
    "Hay ventas agregadas en dólares sin confirmar. En Ventas, busca las marcadas «Por confirmar» y abre «Más» en cada una: si sus montos están en dólares, elige «Convertir a soles»; si ya están en soles, elige «Ya están en soles». Después vuelve a generar el archivo.",
  /** Spec 072 (P-2): qué hacer con el error `MONTOS_POR_CONFIRMAR` en compras. */
  ayudaMontosPorConfirmar:
    "Hay compras agregadas en dólares sin confirmar. En Compras, filtra «Montos por confirmar» y revisa cada una: si sus montos están en dólares, elige «Convertir a soles»; si ya están en soles, elige «Ya están en soles». Después vuelve a generar el archivo.",
  /** Nombre en español de los códigos del previo que antes se mostraban crudos (spec 020, DT-6). */
  codigosPrevio: {
    CUADRE: "Los montos no cuadran con el total",
    USD_SIN_TC: "Falta el tipo de cambio de un comprobante en USD",
    MONTOS_POR_CONFIRMAR: "Falta confirmar si los montos están en soles",
    MONTOS_EN_DOLARES: "Los montos están en dólares y deben ir en soles",
    SALTO_CORRELATIVIDAD: "Salto en la correlatividad de los comprobantes",
    // Spec 043 (R-3, R-4): aviso de archivo vacío y errores de los datos que pide el formato oficial.
    SIN_FILAS: "Sin operaciones",
    FALTA_VENCIMIENTO: "Falta la fecha de vencimiento o de pago",
    FALTA_DOC_MODIFICADO: "Falta el documento que modifica la nota",
    DAM_ANIO: "Año de la DAM o DSI no válido",
    FALTA_NOMBRE_CLIENTE: "Falta el nombre del cliente",
    // Spec 059a (R-13): aviso; no impide generar.
    NOTA_DE_EXCLUIDA: "Nota de una venta excluida",
    // Spec 058b (R-10): avisos; no impiden generar.
    FECHA_CORREGIDA: "Fecha corregida",
    TC_CORREGIDO: "Tipo de cambio corregido",
    // Spec 060a (P-5): aviso; no impide generar.
    IVAP_NO_CUADRA: "IVAP que no cuadra",
    // Spec 060a (P-7): aviso; no impide generar.
    DESCUENTO_SIN_IGV: "Descuento sin IGV",
  } as Readonly<Record<string, string>>,
  /** Spec 043 (R-3): texto de respaldo del aviso `SIN_FILAS` si el servidor no manda explicación. */
  sinOperaciones: "Sin operaciones: se enviará un archivo vacío",
  /** Spec 043 (R-4): qué pide cada error nuevo del formato oficial. */
  ayudaDatosOficiales: {
    FALTA_VENCIMIENTO:
      "Falta la fecha de vencimiento o de pago: la piden los comprobantes tipo 14 y, en compras, también los tipos 46 y 50 a 54.",
    FALTA_DOC_MODIFICADO:
      "Falta el documento que modifica una nota de crédito o débito (07, 08, 87, 88): fecha, tipo, serie y número; en compras, también el código de aduana cuando lo modificado es una DAM o DSI (50 o 52).",
    DAM_ANIO:
      "El año de la DAM o DSI (tipos 50 a 54) debe ser mayor que 1981 y no posterior al año del periodo.",
    FALTA_NOMBRE_CLIENTE:
      "Falta el nombre del cliente: es obligatorio en facturas y en boletas de S/ 700.00 o más.",
  } as Readonly<Record<string, string>>,
  filasViejasAviso:
    "Las filas descargadas antes de que el archivo pidiera estos datos pueden necesitar completarlos. Vuelve a descargar la propuesta del periodo para traerlos.",
  filasViejasEditar:
    "También puedes completarlos con «Editar datos para SUNAT» en la fila, en compras y en ventas.",
  errores: {
    prevalidacion_fallida: "Hay errores por corregir antes de generar el archivo.",
    formato_no_oficial: "El formato del archivo aún no es el oficial de SUNAT.",
    resumen_cambiado: "El periodo cambió desde que viste el previo.",
    estado_invalido: "El estado del periodo cambió desde que viste el previo.",
    periodo_generado: "El periodo ya está generado: reábrelo para generar de nuevo.",
    periodo_revisado:
      "El periodo está revisado: solo quien puede aprobar y generar lo modifica.",
    cliente_archivado: "El cliente está archivado y es de solo lectura.",
    archivo_alterado: "El archivo guardado no coincide con su huella: no se puede descargar.",
    resumen_fuera_de_rango:
      "No se pudo calcular el resumen del archivo: hay montos fuera de rango.",
    solicitud_invalida: "Revisa los datos: la solicitud no es válida.",
    respuesta_invalida: MENSAJES.errorGeneral,
  } as Readonly<Record<string, string>>,
} as const;

/** Spec 072: los avisos de moneda hablan del libro del archivo. */
export const avisosMonedaDe = (libro: LibroArchivo) =>
  libro === "ventas" ? MENSAJES_ARCHIVO.avisosMonedaVentas : MENSAJES_ARCHIVO.avisosMoneda;

/** Spec 072 (P-2): qué hacer con `MONTOS_POR_CONFIRMAR` según el libro. */
export const ayudaPorConfirmarDe = (libro: LibroArchivo): string =>
  libro === "ventas" ? MENSAJES_ARCHIVO.ayudaMontosPorConfirmarVentas : MENSAJES_ARCHIVO.ayudaMontosPorConfirmar;

export interface ErrorArchivo {
  ok: false;
  status: number;
  /** Código del servidor, `""` si no hubo, o `"respuesta_invalida"` si la respuesta no cumplió el esquema. */
  codigo: string;
  mensaje: string;
  /** Hay que volver a pedir el previo (409 o 422 de la generación: P-10). */
  recargar: boolean;
}

export type ResultadoArchivo<T> =
  | { ok: true; status: number; datos: T }
  | ErrorArchivo;

const codigoDe = (datos: unknown): string => {
  const c = (datos as { codigo?: unknown } | null)?.codigo;
  return typeof c === "string" ? c : "";
};

/** Mensaje visible por código del servidor y, si no se conoce, por estado HTTP. Nunca muestra el cuerpo. */
export function mensajeDeErrorArchivo(status: number, datos: unknown): string {
  const porCodigo = MENSAJES_ARCHIVO.errores[codigoDe(datos)];
  if (porCodigo !== undefined) return porCodigo;
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 404) return MENSAJES.noEncontrado;
  return MENSAJES.errorGeneral;
}

const falla = (status: number, datos: unknown): ErrorArchivo => ({
  ok: false,
  status,
  codigo: codigoDe(datos),
  mensaje: mensajeDeErrorArchivo(status, datos),
  recargar: status === 409 || status === 422,
});

const respuestaInvalida = (status: number): ErrorArchivo => ({
  ok: false,
  status,
  codigo: "respuesta_invalida",
  mensaje: MENSAJES.errorGeneral,
  recargar: false,
});

interface Esquema<T> {
  safeParse(valor: unknown): { success: boolean; data?: T };
}

async function pedir<T>(
  ruta: string,
  esquema: Esquema<T>,
  opciones: { method?: string; body?: unknown } = {},
): Promise<ResultadoArchivo<T>> {
  let r;
  try {
    r = await api<unknown>(ruta, opciones);
  } catch {
    return respuestaInvalida(0);
  }
  if (!r.ok) return falla(r.status, r.datos);
  const analizado = esquema.safeParse(r.datos);
  if (!analizado.success || analizado.data === undefined) {
    return respuestaInvalida(r.status);
  }
  return { ok: true, status: r.status, datos: analizado.data };
}

const esquemaTrabajo: Esquema<{ trabajoId: string }> = {
  safeParse(valor) {
    const id = (valor as { trabajoId?: unknown } | null)?.trabajoId;
    return typeof id === "string" && id !== ""
      ? { success: true, data: { trabajoId: id } }
      : { success: false };
  },
};

const esquemaVersiones: Esquema<VersionArchivoDto[]> = {
  safeParse(valor) {
    if (!Array.isArray(valor)) return { success: false };
    const datos: VersionArchivoDto[] = [];
    for (const elemento of valor as unknown[]) {
      const p = versionArchivoSchema.safeParse(elemento);
      if (!p.success) return { success: false };
      datos.push(p.data);
    }
    return { success: true, data: datos };
  },
};

/** `/clientes/:clienteId/periodos/:periodo/{libro}/archivos`. */
export const rutaArchivos = (
  clienteId: string,
  periodo: string,
  libro: LibroArchivo,
): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/${libro}/archivos`;

/** `GET …/archivos/previo` (`clientes.ver`). */
export const obtenerPrevioArchivo = (
  clienteId: string,
  periodo: string,
  libro: LibroArchivo,
): Promise<ResultadoArchivo<PrevioArchivoDto>> =>
  pedir(`${rutaArchivos(clienteId, periodo, libro)}/previo`, previoArchivoSchema);

/** `GET …/archivos` (`clientes.ver`): la mayor versión primero. */
export const listarVersionesArchivo = (
  clienteId: string,
  periodo: string,
  libro: LibroArchivo,
): Promise<ResultadoArchivo<VersionArchivoDto[]>> =>
  pedir(rutaArchivos(clienteId, periodo, libro), esquemaVersiones);

/**
 * `POST …/archivos` (`sire.aprobar_generar`): envía el estado y la huella del previo que la persona vio (P-2).
 * 202 `{trabajoId}`; 409 y 422 piden recargar el previo (P-10).
 */
export const generarArchivo = (
  clienteId: string,
  periodo: string,
  libro: LibroArchivo,
  cuerpo: GenerarArchivo,
): Promise<ResultadoArchivo<{ trabajoId: string }>> =>
  pedir(rutaArchivos(clienteId, periodo, libro), esquemaTrabajo, {
    method: "POST",
    body: cuerpo,
  });

/** Texto de un código del previo: el nombre en español si lo hay, y si no el código tal cual. */
export const nombreCodigoPrevio = (codigo: string): string =>
  Object.hasOwn(MENSAJES_ARCHIVO.codigosPrevio, codigo) ? MENSAJES_ARCHIVO.codigosPrevio[codigo]! : codigo;

/**
 * Nombre de descarga de una versión anterior (spec 020, D-9, P-6): «LE….zip» → «LE…_v2.zip». La versión más
 * reciente conserva el nombre del servidor; el contenido del ZIP no cambia.
 */
export const nombreZipVersion = (nombreZip: string, version: number): string =>
  `${nombreZip.replace(/\.zip$/i, "")}_v${version}.zip`;

export type ResultadoDescarga =
  | { ok: true; status: number; archivo: Blob; nombre: string }
  | ErrorArchivo;

/**
 * ZIP de una versión (`clientes.ver`, P-4). `api()` solo lee JSON, así que esta ruta usa `fetch` con las mismas
 * cabeceras de sesión y entrega el archivo como `Blob`; nunca interpreta su contenido.
 */
export async function descargarVersionArchivo(
  clienteId: string,
  periodo: string,
  libro: LibroArchivo,
  archivoId: string,
  nombreZip: string,
): Promise<ResultadoDescarga> {
  try {
    const sesion = await obtenerSesion();
    if (!sesion) return falla(401, null);
    const headers: Record<string, string> = {};
    if (sesion.estudioActivo) headers["X-Estudio"] = sesion.estudioActivo.id;
    const ruta = `/api${rutaArchivos(clienteId, periodo, libro)}/${encodeURIComponent(archivoId)}/zip`;
    const respuesta = await fetch(ruta, {
      method: "GET",
      credentials: "same-origin",
      headers,
    });
    if (!respuesta.ok) {
      let cuerpo: unknown = null;
      try {
        cuerpo = JSON.parse(await respuesta.text()) as unknown;
      } catch {
        cuerpo = null;
      }
      return falla(respuesta.status, cuerpo);
    }
    const archivo = await respuesta.blob();
    const disposicion = respuesta.headers.get("content-disposition") ?? "";
    const nombre =
      /filename="([A-Za-z0-9._-]{1,100})"/.exec(disposicion)?.[1] ?? nombreZip;
    return { ok: true, status: respuesta.status, archivo, nombre };
  } catch {
    return respuestaInvalida(0);
  }
}
