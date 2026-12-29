// Textos de los errores del archivo real del SIRE, iguales en ventas y compras (spec 044, A2 y A3). El servidor responde
// `{ codigo }`; aquí solo se traduce a un mensaje claro. Nunca se muestra el cuerpo de la respuesta ni el contenido del archivo.

export const MENSAJES_ARCHIVO_SIRE = {
  // 422 archivo_ajeno: RUC o periodo del archivo distintos de los elegidos.
  archivoAjeno:
    "El archivo no corresponde a este cliente o a este periodo. Descarga del portal SIRE el archivo del RUC y del periodo elegidos.",
  // 400 columnas_faltantes: falta una columna del encabezado del SIRE.
  columnasFaltantes:
    "Al archivo le faltan columnas del archivo del SIRE. Descárgalo de nuevo del portal sin modificarlo.",
  // 422 columna_sin_equivalente: monto en exportación, IVAP, descuentos u operaciones gratuitas.
  columnaSinEquivalente:
    "El archivo trae importes en columnas que ContApp aún no maneja (exportaciones, IVAP, descuentos u operaciones gratuitas). No se importó nada.",
  // 422 rango_no_soportado y motivo del trabajo de descarga (spec 060a, R-9).
  rangoNoSoportado:
    "La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.",
  // 422 filas_con_errores desde el lector del archivo real (monto, fecha o moneda ilegibles).
  filasConErrores: "El archivo tiene filas que no se pueden leer. No se importó nada.",
  // 400 archivo_invalido: ni TXT/ZIP del SIRE ni formato de ContApp (solo en desarrollo).
  archivoInvalido:
    "El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).",
  // 422 layout_no_oficial: el formato de ContApp está bloqueado en producción.
  layoutNoOficial:
    "Este formato solo existe para pruebas. Importa el archivo que descargaste del portal SIRE.",
  // 413 archivo_demasiado_grande.
  archivoGrande: "El archivo supera el tamaño permitido.",
  // 422 propuesta_demasiado_grande.
  propuestaGrande: "La propuesta supera las 20.000 filas permitidas.",
} as const;

/** Mensaje de un código propio del archivo real, o `null` si el código no es de este grupo. */
export function mensajeDeArchivoSire(status: number, datos: unknown): string | null {
  const codigo = (datos as { codigo?: unknown } | null)?.codigo;
  if (status === 422 && codigo === "archivo_ajeno") return MENSAJES_ARCHIVO_SIRE.archivoAjeno;
  if (status === 400 && codigo === "columnas_faltantes") return MENSAJES_ARCHIVO_SIRE.columnasFaltantes;
  if (status === 422 && codigo === "columna_sin_equivalente") {
    return MENSAJES_ARCHIVO_SIRE.columnaSinEquivalente;
  }
  if (status === 422 && codigo === "rango_no_soportado") return MENSAJES_ARCHIVO_SIRE.rangoNoSoportado;
  if (status === 422 && codigo === "filas_con_errores") return MENSAJES_ARCHIVO_SIRE.filasConErrores;
  if (status === 400 && codigo === "archivo_invalido") return MENSAJES_ARCHIVO_SIRE.archivoInvalido;
  if (status === 422 && codigo === "layout_no_oficial") return MENSAJES_ARCHIVO_SIRE.layoutNoOficial;
  if (status === 413) return MENSAJES_ARCHIVO_SIRE.archivoGrande;
  if (status === 422 && codigo === "propuesta_demasiado_grande") {
    return MENSAJES_ARCHIVO_SIRE.propuestaGrande;
  }
  return null;
}
