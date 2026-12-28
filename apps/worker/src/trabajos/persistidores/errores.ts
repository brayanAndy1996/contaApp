// Errores de la descarga de la propuesta (spec 013, D3). Son `ErrorDatos` (no se reintentan; el trabajo queda
// `error/datos_invalidos`) y el código fino va en `detalle`, un literal fijo: nunca lleva el contenido de una fila.
import { ErrorDatos } from "@contapp/sunat";

export type DetalleErrorPropuesta =
  | "libro_no_soportado"
  | "parametros_invalidos"
  | "usuario_requerido"
  | "respuesta_inconsistente"
  | "fila_invalida"
  | "propuesta_demasiado_grande"
  // Spec 044: `sire.propuesta.importar` (el archivo que subió el contador).
  | "objeto_no_encontrado"
  | "objeto_ajeno"
  | "archivo_ajeno"
  | "archivo_invalido"
  | "columna_sin_equivalente"
  // Spec 060a (R-9): comprobantes agrupados por rango; tiene motivo propio (`clasificarFallo`).
  | "rango_no_soportado";

export class ErrorPropuesta extends ErrorDatos {
  constructor(readonly detalle: DetalleErrorPropuesta) {
    super();
  }
}
