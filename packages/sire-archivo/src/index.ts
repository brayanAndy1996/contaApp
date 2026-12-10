// Lector del archivo del SIRE (TXT y ZIP): movido de `packages/sunat/src/http` en la spec 044 (T1), sin cambiar su lógica.
// `sunat`, `apps/backend` y `apps/worker` lo importan; `domain` y `apps/frontend` no.
export * from "./errores.js";
export { detectarFormato, esSireEnOtraCodificacion, type FormatoArchivoSire } from "./detectar.js";
export * from "./filas.js";
// Spec 043: validación de los datos para SUNAT de una fila de la propuesta (mapeo, fila de compras y persistidor de ventas).
export { validarDatosOficiales, type LibroDatosOficiales } from "./datos-oficiales.js";
export { indicesPorEncabezado, mismoEncabezado, normalizarEncabezado } from "./txt/encabezados.js";
export { leerTxt, type TxtLeido } from "./txt/leer-txt.js";
// Spec 044 (H-044-1-1): el tope de filas de la importación, antes de leer.
export { superaFilasTxt } from "./txt/contar-filas.js";
export { mapearCompras } from "./txt/mapeo-compras.js";
export { mapearVentas } from "./txt/mapeo-ventas.js";
export { celda, fecha, monto, tipoCambio, type EsperadoTxt } from "./txt/valores.js";
export {
  MAX_ENTRADAS_ZIP,
  RAZON_MAX_ZIP,
  TOPE_ZIP_COMPRIMIDO,
  TOPE_ZIP_DESCOMPRIMIDO,
  TOPE_ZIP_DESCOMPRIMIDO_TOTAL,
  extraerTxtDeZip,
} from "./zip-seguro.js";
// Spec 044: validación de una fila de compras del SIRE, la del persistidor del worker y la vista previa de «Importar propuesta».
export { validarFilaCompraSire, type ColumnaMontoSire, type FilaCompraSireValida } from "./fila-compras.js";
// Spec 044 (R-1, R-3): la lectura del archivo que se importa, una sola para el backend y el worker; tope descomprimido de 16 MiB.
export {
  ErrorArchivoDemasiadoGrande,
  TOPE_FILAS_IMPORTACION,
  TOPE_IMPORTACION_DESCOMPRIMIDO,
  leerArchivoCompras,
  txtParaImportar,
  type FilaCompraLeida,
} from "./importar.js";
