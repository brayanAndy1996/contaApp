// Spec 075 (P-3, D-4, D-5): aperturas automáticas dentro de la revisión del buzón de un cliente autorizado. Sin IO.

/** Tope de mensajes que una revisión abre sola por cliente (P-3); el repositorio rechaza uno mayor. */
export const TOPE_APERTURAS_REVISION = 10;

/**
 * Tiempo máximo (ms) del lote de aperturas de una revisión (D-5): cada apertura recorre las bandejas del portal; pasado este
 * tiempo el lote se corta y lo restante queda para la revisión siguiente.
 */
export const MS_APERTURAS_REVISION = 10 * 60 * 1000;

/**
 * Enfriamiento (horas) de un mensaje cuya apertura automática falló (D-5, enmienda T14 r2): no vuelve a ser candidato hasta
 * pasado este tiempo; después vuelve, detrás de los nunca fallidos. Un transitorio se reintenta así al día siguiente y un
 * mensaje «veneno» no bloquea a los demás.
 */
export const HORAS_ENFRIAMIENTO_APERTURA = 24;
