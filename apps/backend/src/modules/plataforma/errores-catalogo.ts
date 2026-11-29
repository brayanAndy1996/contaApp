import { HttpException, HttpStatus } from "@nestjs/common";
import { CatalogoRepoError } from "@contapp/db";

/** Códigos del catálogo global del super-admin (spec 033, plan «API»). El cuerpo es solo `{ codigo }`, sin eco de la entrada (D-8). */
export type CodigoCatalogo =
  | "entrada_invalida"
  | "ruc_existente"
  | "version_cambiada"
  | "no_encontrado"
  | "permiso_denegado";

const ESTADO: Record<CodigoCatalogo, number> = {
  entrada_invalida: HttpStatus.BAD_REQUEST,
  ruc_existente: HttpStatus.CONFLICT,
  version_cambiada: HttpStatus.CONFLICT,
  no_encontrado: HttpStatus.NOT_FOUND,
  permiso_denegado: HttpStatus.FORBIDDEN,
};

export class CatalogoError extends HttpException {
  readonly codigo: CodigoCatalogo;

  constructor(codigo: CodigoCatalogo) {
    super({ codigo }, ESTADO[codigo]);
    this.name = "CatalogoError";
    this.codigo = codigo;
  }
}

/**
 * SQLSTATE de `auth.catalogo_*` (0091) → HTTP: `42501` → 403 `permiso_denegado` (sesión sin alta o sin factor), `22023` → 400
 * `entrada_invalida`, `P0002` → 404 `no_encontrado`, `CA409` → 409 `version_cambiada`, `CA420` → 409 `ruc_existente`. Cualquier otro
 * error pasa tal cual (el filtro global lo responde 500 sin detalle).
 */
export function aErrorCatalogo(e: unknown): unknown {
  if (!(e instanceof CatalogoRepoError)) return e;
  switch (e.codigo) {
    case "42501":
      return new CatalogoError("permiso_denegado");
    case "22023":
      return new CatalogoError("entrada_invalida");
    case "P0002":
      return new CatalogoError("no_encontrado");
    case "CA409":
      return new CatalogoError("version_cambiada");
    case "CA420":
      return new CatalogoError("ruc_existente");
    default:
      return e;
  }
}
