import { HttpException, HttpStatus } from "@nestjs/common";
import { ComprasRepoError, EnviosRepoError, VentasRepoError, type MotivoEnvioSire } from "@contapp/db";
import { AccesoError } from "../acceso/errores.js";

/**
 * Códigos propios de las rutas de envío a SUNAT (spec 032, plan «HTTP»). `cliente_archivado`, `credencial_no_configurada`,
 * `permiso_denegado`, `no_encontrado` y `solicitud_invalida` son de `AccesoError`.
 */
export type CodigoEnvios =
  | Exclude<MotivoEnvioSire, "transicion_invalida">
  | "estado_no_verificable"
  | "credencial_invalida"
  | "requiere_confirmacion_enviado";

const ESTADO: Record<CodigoEnvios, number> = {
  escritura_apagada: HttpStatus.CONFLICT,
  envio_en_curso: HttpStatus.CONFLICT,
  version_no_vigente: HttpStatus.CONFLICT,
  formato_no_oficial: HttpStatus.CONFLICT,
  periodo_no_generado: HttpStatus.CONFLICT,
  hay_cambios_pendientes: HttpStatus.CONFLICT,
  sin_ticket_sin_errores: HttpStatus.CONFLICT,
  confirmacion_ajena: HttpStatus.CONFLICT,
  confirmacion_usada: HttpStatus.CONFLICT,
  confirmacion_vencida: HttpStatus.CONFLICT,
  estado_no_verificable: HttpStatus.CONFLICT,
  credencial_invalida: HttpStatus.CONFLICT,
  requiere_confirmacion_enviado: HttpStatus.CONFLICT,
  // R-5: lo que el usuario confirma no coincide con lo que se va a enviar.
  sha256_distinto: HttpStatus.UNPROCESSABLE_ENTITY,
  periodo_escrito_distinto: HttpStatus.UNPROCESSABLE_ENTITY,
};

/** Error de envíos: cuerpo `{ codigo }` sin eco de la entrada, de SUNAT ni de la BD; el filtro global lo responde tal cual. */
export class EnviosError extends HttpException {
  readonly codigo: CodigoEnvios;

  constructor(codigo: CodigoEnvios) {
    super({ codigo }, ESTADO[codigo]);
    this.name = "EnviosError";
    this.codigo = codigo;
  }
}

/**
 * Traduce lo que lanzan las funciones acotadas de 0102 a HTTP: motivo fijo de CA409/CA422 → su código; 42501 → 403; P0002 → 404;
 * 55000 (cliente archivado) → 409 `cliente_archivado`; 22023 → 400. Lo demás sigue como estaba (500 sin eco).
 */
export function traducirEnvios(e: unknown): unknown {
  if (!(e instanceof EnviosRepoError)) return e;
  if (e.motivo !== null && e.motivo !== "transicion_invalida") return new EnviosError(e.motivo);
  if (e.codigo === "42501") return new AccesoError("permiso_denegado");
  if (e.codigo === "P0002") return new AccesoError("no_encontrado");
  if (e.codigo === "55000") return new AccesoError("cliente_archivado");
  if (e.codigo === "22023") return new AccesoError("solicitud_invalida");
  return e;
}

/**
 * R-7 en BD (D-2): el trigger de reabrir periodo lanza CA409 (`envio_en_curso`) cuando un envío no final lo ocupa justo entre la
 * lectura y el UPDATE (carrera `confirmar` ∥ reabrir). Es el único CA409 de `fijarEstadoPeriodo{,Ventas}`.
 */
export function traducirReabrir(e: unknown): unknown {
  if ((e instanceof ComprasRepoError || e instanceof VentasRepoError) && e.codigo === "CA409") {
    return new EnviosError("envio_en_curso");
  }
  return e;
}
