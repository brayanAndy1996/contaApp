import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * Spec 046: `no_leido` (409) al pedir «Abrir» un mensaje que SUNAT aún da por no leído (con el portal real abrirlo lo marcaría: RF-126).
 * Spec 046 T14-2: `no_descargable` (409) al pedir la descarga de un adjunto que ContApp nunca bajó (SOL real: se abre en SOL).
 * Códigos propios de las rutas del buzón (spec 023, D-6). `cliente_archivado` y `credencial_no_configurada` son de `AccesoError`;
 * aquí van la credencial inválida (409) y el enfriamiento de «Revisar ahora» (429, con `Retry-After`). Spec 024: `cursor_invalido`
 * y `comentario_requerido` (400) y `atenciones_ocupadas` (503, tras reintentar un interbloqueo). El 409 `atencion_cambiada` lleva
 * además el estado vigente, así que lo responde el controlador y no es un error. Spec 075: `confirmacion_requerida` (400) al activar
 * la lectura completa sin `confirmo`.
 */
export type CodigoBuzon =
  | "credencial_invalida"
  | "captura_reciente"
  | "cursor_invalido"
  | "comentario_requerido"
  | "confirmacion_requerida"
  | "atenciones_ocupadas"
  | "no_leido"
  | "no_descargable";

const ESTADO: Record<CodigoBuzon, number> = {
  credencial_invalida: HttpStatus.CONFLICT,
  captura_reciente: HttpStatus.TOO_MANY_REQUESTS,
  cursor_invalido: HttpStatus.BAD_REQUEST,
  comentario_requerido: HttpStatus.BAD_REQUEST,
  confirmacion_requerida: HttpStatus.BAD_REQUEST,
  atenciones_ocupadas: HttpStatus.SERVICE_UNAVAILABLE,
  no_leido: HttpStatus.CONFLICT,
  no_descargable: HttpStatus.CONFLICT,
};

/** Error del buzón: cuerpo `{ codigo }` sin eco de la entrada ni datos del cliente; el filtro global lo responde tal cual. */
export class BuzonError extends HttpException {
  readonly codigo: CodigoBuzon;
  /** Segundos que debe esperar quien pide (solo `captura_reciente`); el controlador lo pone en `Retry-After`. */
  readonly reintentarEnSeg?: number;

  constructor(codigo: CodigoBuzon, reintentarEnSeg?: number) {
    super({ codigo }, ESTADO[codigo]);
    this.name = "BuzonError";
    this.codigo = codigo;
    if (reintentarEnSeg !== undefined) this.reintentarEnSeg = reintentarEnSeg;
  }
}
