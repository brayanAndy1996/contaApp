import { HttpException, HttpStatus } from "@nestjs/common";

/** Códigos propios de la eliminación de clientes (spec 037). 400, 403 y 404 son de `AccesoError`. */
export type CodigoEliminacion =
  | "cliente_no_archivado"
  | "ruc_no_coincide"
  | "eliminacion_inexistente"
  | "eliminacion_vencida"
  | "cliente_en_eliminacion";

const ESTADO: Record<CodigoEliminacion, number> = {
  cliente_no_archivado: HttpStatus.CONFLICT,
  // D-1: el RUC escrito no es el del cliente (sin revelar el real).
  ruc_no_coincide: HttpStatus.UNPROCESSABLE_ENTITY,
  eliminacion_inexistente: HttpStatus.CONFLICT,
  eliminacion_vencida: HttpStatus.CONFLICT,
  cliente_en_eliminacion: HttpStatus.CONFLICT,
};

/** Error de la eliminación: cuerpo `{ codigo }` sin eco de la entrada. El filtro global responde solo el código. */
export class EliminacionHttpError extends HttpException {
  readonly codigo: CodigoEliminacion;

  constructor(codigo: CodigoEliminacion) {
    super({ codigo }, ESTADO[codigo]);
    this.name = "EliminacionHttpError";
    this.codigo = codigo;
  }
}
