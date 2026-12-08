import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req, StreamableFile } from "@nestjs/common";
import type { LibroEnvioSire } from "@contapp/db";
import type {
  ConfirmarEnvioRespuestaDto,
  EnvioDetalleDto,
  EnvioVistaDto,
  PrepararEnvioRespuestaDto,
} from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { AccesoError } from "../acceso/errores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { EnviosService } from "./envios.service.js";

/** Permisos de la sesión (005 D5); sin acceso resuelto, la ruta no se atiende. */
function permisosDe(req: PeticionAcceso): ReadonlySet<string> {
  if (req.acceso === undefined) throw new AccesoError("permiso_denegado");
  return req.acceso.permisos;
}

/**
 * Envío a SUNAT de un libro (spec 032, plan «HTTP»). El libro sale de la ruta (un controlador por libro), nunca del cuerpo; el estudio,
 * de la sesión. Historial, detalle y reporte piden `clientes.ver`; preparar, confirmar y verificar piden `sire.enviar`, que exige el
 * servicio DESPUÉS de `ClienteScopeGuard` (el guard del permiso es `clientes.ver`): quien no está asignado al cliente recibe el 404
 * antes de enterarse de qué permiso falta (012b D9). El periodo, el id y el cuerpo llegan crudos al servicio, que los valida. Todas
 * las respuestas van `no-store`. Se registra ANTES de `VentasModule` y `ComprasModule`: su `GET :compraId` capturaría `envios`.
 */
abstract class EnviosBaseController {
  protected abstract readonly libro: LibroEnvioSire;

  constructor(@Inject(EnviosService) protected readonly servicio: EnviosService) {}

  /** 200 `{ confirmacionId, expiraEn, resumen }` (R-5, primera confirmación). */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Post("preparar")
  @HttpCode(200)
  preparar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Body() cuerpo: unknown,
  ): Promise<PrepararEnvioRespuestaDto> {
    return this.servicio.preparar(sesion, alcanceDe(req.acceso), permisosDe(req), clienteId, periodo, this.libro, cuerpo);
  }

  /** 202 `{ envioId, jobId }`: crea el envío `pendiente` y encola su trabajo; nunca llama a SUNAT. */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Post("confirmar")
  @HttpCode(202)
  confirmar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Body() cuerpo: unknown,
  ): Promise<ConfirmarEnvioRespuestaDto> {
    return this.servicio.confirmar(sesion, alcanceDe(req.acceso), permisosDe(req), clienteId, periodo, this.libro, cuerpo);
  }

  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Get()
  listar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
  ): Promise<EnvioVistaDto[]> {
    return this.servicio.listar(sesion, alcanceDe(req.acceso), clienteId, periodo, this.libro);
  }

  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Get(":envioId")
  detalle(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("envioId") envioId: string,
  ): Promise<EnvioDetalleDto> {
    return this.servicio.detalle(sesion, alcanceDe(req.acceso), clienteId, periodo, this.libro, envioId);
  }

  /** 202 `{ envioId, jobId }`: encola el seguimiento del ticket (`incierto`, `sin_respuesta` o `estado_desconocido`). */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Post(":envioId/verificar")
  @HttpCode(202)
  verificar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("envioId") envioId: string,
  ): Promise<ConfirmarEnvioRespuestaDto> {
    return this.servicio.verificar(sesion, alcanceDe(req.acceso), permisosDe(req), clienteId, periodo, this.libro, envioId);
  }

  /** El reporte de errores (P-8) como ADJUNTO, `application/zip` y `nosniff`. */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Header("X-Content-Type-Options", "nosniff")
  @Get(":envioId/reporte")
  async reporte(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("envioId") envioId: string,
  ): Promise<StreamableFile> {
    const { nombre, bytes } = await this.servicio.reporte(sesion, alcanceDe(req.acceso), clienteId, periodo, this.libro, envioId);
    return new StreamableFile(bytes, {
      type: "application/zip",
      disposition: `attachment; filename="${nombre}"`,
      length: bytes.length,
    });
  }
}

/** Envíos de COMPRAS: `clientes/:clienteId/periodos/:periodo/compras/envios`. */
@Controller("clientes/:clienteId/periodos/:periodo/compras/envios")
export class EnviosComprasController extends EnviosBaseController {
  protected readonly libro = "compras" as const;
}

/** Envíos de VENTAS: las mismas rutas bajo `ventas/envios`. */
@Controller("clientes/:clienteId/periodos/:periodo/ventas/envios")
export class EnviosVentasController extends EnviosBaseController {
  protected readonly libro = "ventas" as const;
}
