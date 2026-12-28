// Soporte de las pruebas de la spec 044 (T2): importar el archivo real del SIRE desde la pantalla de ventas y la nueva de compras.
// Son el CONTRATO de T5: las pantallas deben mostrar estos textos EXACTOS (T5 los agrega a `lib/ventas.ts` y `lib/compras.ts`).
// Solo datos de prueba.

/** Mensajes de error del archivo real, iguales en ventas y compras (códigos de 044; el servidor responde `{ codigo }`). */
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
  // 060a (R-9), literal de la spec: 422 rango_no_soportado y motivo del trabajo de descarga.
  rangoNoSoportado:
    "La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.",
  // 422 filas_con_errores desde el lector del archivo real (monto, fecha o moneda ilegibles).
  filasConErrores: "El archivo tiene filas que no se pueden leer. No se importó nada.",
} as const;

/** Textos de la pantalla nueva `/clientes/:id/compras/importar` y del enlace en compras. */
export const MENSAJES_IMPORTAR_COMPRAS = {
  ...MENSAJES_ARCHIVO_SIRE,
  // 060a (T22): compras tiene su propio texto (ventas sigue con el de arriba). Con `columna` la nombra; sin ella, no.
  columnaSinEquivalente:
    "El archivo trae importes o datos en una columna que ContApp aún no maneja en compras. No se importó nada.",
  columnaSinEquivalenteDe: (columna: string) =>
    `El archivo trae importes o datos en la columna «${columna}», que ContApp aún no maneja en compras. No se importó nada.`,
  titulo: "Importar propuesta de compras",
  enlaceImportar: "Importar propuesta",
  volverACompras: "Volver a compras",
  etiquetaPeriodo: "Periodo (AAAAMM)",
  periodoInvalido: "Ingresa un periodo válido (AAAAMM).",
  archivo: "Archivo del SIRE (.txt o .zip)",
  revisarArchivo: "Revisar archivo",
  confirmarImportacion: "Confirmar importación",
  validas: (n: number) => `Filas válidas: ${n}`,
  conError: (n: number) => `Filas con error: ${n}`,
  estadoFila: { valida: "Válida", conError: "Con error" },
  corregirFilas: "Corrige las filas con error: si alguna falla no se guarda nada.",
  motivos: { fila_invalida: "La fila no tiene el formato del archivo del SIRE." },
  // 202 { trabajoId }: la importación corre en segundo plano.
  enCola: "La importación quedó en cola. Cuando termine verás las compras del periodo.",
  verCompras: "Ver compras del periodo",
  archivoInvalido: "El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).",
  archivoGrande: "El archivo supera el tamaño permitido.",
  propuestaGrande: "La propuesta supera las 20.000 filas permitidas.",
} as const;

export type MotivoFilaCompraImportada = keyof typeof MENSAJES_IMPORTAR_COMPRAS.motivos;

export function filaCompraImportadaDe(n: number, motivos: MotivoFilaCompraImportada[] = []) {
  return { n, estado: motivos.length > 0 ? "error" : "valida", motivos, advertencias: [] as string[] };
}

export function vistaPreviaComprasDe(filas: ReturnType<typeof filaCompraImportadaDe>[]) {
  const validas = filas.filter((f) => f.estado === "valida").length;
  return { filas, validas, conError: filas.length - validas, conAdvertencia: 0 };
}

/** Texto del archivo con un canario: su contenido jamás debe verse en pantalla. */
export const CANARIO_ARCHIVO_COMPRAS = "CANARIO-COMPRAS-ARCHIVO-5c2e";
export const TXT_COMPRAS = [
  "RUC|Periodo|Serie del CDP|Total CP",
  `20700000002|202610|F001|${CANARIO_ARCHIVO_COMPRAS}`,
].join("\n");
/** Bytes de un ZIP mínimo (cabecera de zip): el contenido no importa, solo se reenvía crudo. */
export const BYTES_ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0xca, 0xfe, 0xba, 0xbe, 0x00, 0xff]);
