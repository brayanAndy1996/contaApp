import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Put, Query, Req, Res, StreamableFile } from "@nestjs/common";
import type {
  AbrirMensajeRespuesta,
  AtencionDetalle,
  DetalleMensaje,
  LecturaBuzonDto,
  PaginaMensajesBuzon,
  RevisarBuzonRespuesta,
} from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { disposicionAdjunta, mimeSeguro } from "./apoyo.js";
import { AtencionBuzonService } from "./atencion.service.js";
import { AutorizacionBuzonService } from "./autorizacion.service.js";
import { BandejaBuzonService } from "./bandeja.service.js";
import { BuzonError } from "./errores.js";
import { LecturaBuzonService } from "./lectura.service.js";
import { SolicitudBuzonService } from "./solicitud.service.js";

/** Lo mínimo de la respuesta de Express que usan estas rutas (el 200 de un trabajo vivo y `Retry-After`). */
interface RespuestaHttp {
  status(codigo: number): unknown;
  setHeader(nombre: string, valor: string): unknown;
}

/**
 * Buzón SOL del cliente (spec 023, D-6, D-8). El permiso lo exige `PermisoGuard` (`buzon.ver`; abrir, `buzon.marcar_leido`; la casilla, `buzon.autorizar_lectura`) y el
 * alcance `ClienteScopeGuard` (`:clienteId`: ajeno, no asignado e inexistente dan el mismo 404). Query y cuerpo llegan crudos al
 * servicio: el cuerpo se ignora y la query se valida con `@contapp/shared` (400 `solicitud_invalida`). Todo `no-store`.
 */
@Controller("clientes/:clienteId/buzon")
export class BuzonController {
  constructor(
    @Inject(SolicitudBuzonService) private readonly solicitud: SolicitudBuzonService,
    @Inject(LecturaBuzonService) private readonly lectura: LecturaBuzonService,
    @Inject(BandejaBuzonService) private readonly bandeja: BandejaBuzonService,
    @Inject(AtencionBuzonService) private readonly atencion: AtencionBuzonService,
    @Inject(AutorizacionBuzonService) private readonly autorizacion: AutorizacionBuzonService,
  ) {}

  /** 202 `{ trabajo }` nuevo · 200 con el vivo · 409 · 429 `captura_reciente` con `Retry-After`. Solo encola: no llama a SUNAT. */
  @Permiso("buzon.ver")
  @Header("Cache-Control", "no-store")
  @Post("revisar")
  @HttpCode(202)
  async revisar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Res({ passthrough: true }) res: RespuestaHttp,
  ): Promise<RevisarBuzonRespuesta> {
    try {
      const r = await this.solicitud.revisar(sesion, alcanceDe(req.acceso), clienteId);
      if (!r.nuevo) res.status(200);
      return { trabajo: r.trabajo };
    } catch (e) {
      if (e instanceof BuzonError && e.reintentarEnSeg !== undefined) res.setHeader("Retry-After", String(e.reintentarEnSeg));
      throw e;
    }
  }

  /** Casilla «Activar buzón» (075): 200 con el estado · 400 `confirmacion_requerida` · 409 `cliente_archivado`. */
  @Permiso("buzon.autorizar_lectura")
  @Header("Cache-Control", "no-store")
  @Put("lectura-completa")
  fijarLecturaCompleta(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Body() cuerpo: unknown,
  ): Promise<LecturaBuzonDto> {
    return this.autorizacion.fijar(sesion, alcanceDe(req.acceso), clienteId, cuerpo);
  }

  /** Bandeja fijada en el cliente (024, D-10): la lista de 023 con `cliente`, `atencion` y los filtros de la bandeja. */
  @Permiso("buzon.ver")
  @Header("Cache-Control", "no-store")
  @Get("mensajes")
  listar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Query() query: unknown,
  ): Promise<PaginaMensajesBuzon> {
    return this.bandeja.listarDeCliente(sesion, alcanceDe(req.acceso), clienteId, query);
  }

  @Permiso("buzon.ver")
  @Header("Cache-Control", "no-store")
  @Get("mensajes/:mensajeId")
  detalle(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("mensajeId") mensajeId: string,
  ): Promise<DetalleMensaje> {
    return this.lectura.detalle(sesion, alcanceDe(req.acceso), clienteId, mensajeId);
  }

  /**
   * Marcar como atendido o deshacer (spec 024). 200 `{ atencion }` con el estado resultante; 409 `{ codigo: "atencion_cambiada",
   * atencion }` si otra persona ya cambió el mensaje (con el estado vigente). Los demás errores salen como `{ codigo }`.
   */
  @Permiso("buzon.atender")
  @Header("Cache-Control", "no-store")
  @Post("mensajes/:mensajeId/atencion")
  @HttpCode(200)
  async atender(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("mensajeId") mensajeId: string,
    @Body() cuerpo: unknown,
    @Res({ passthrough: true }) res: RespuestaHttp,
  ): Promise<{ atencion: AtencionDetalle } | { codigo: "atencion_cambiada"; atencion: AtencionDetalle }> {
    const r = await this.atencion.atender(sesion, alcanceDe(req.acceso), clienteId, mensajeId, cuerpo);
    if (!r.cambiada) return { atencion: r.atencion };
    res.status(409);
    return { codigo: "atencion_cambiada", atencion: r.atencion };
  }

  /** 202 `{ trabajo }` nuevo · 200 `{ trabajo }` vivo · 200 `{ trabajo: null }` si el contenido ya se obtuvo. */
  @Permiso("buzon.marcar_leido")
  @Header("Cache-Control", "no-store")
  @Post("mensajes/:mensajeId/abrir")
  @HttpCode(202)
  async abrir(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("mensajeId") mensajeId: string,
    @Res({ passthrough: true }) res: RespuestaHttp,
  ): Promise<AbrirMensajeRespuesta> {
    const r = await this.solicitud.abrir(sesion, alcanceDe(req.acceso), clienteId, mensajeId);
    if (!r.nuevo) res.status(200);
    return { trabajo: r.trabajo };
  }

  /** El adjunto como ATTACHMENT, con el MIME de la fila y `nosniff`: un HTML o SVG guardado jamás se interpreta en el navegador. */
  @Permiso("buzon.ver")
  @Header("Cache-Control", "no-store")
  @Header("X-Content-Type-Options", "nosniff")
  @Get("mensajes/:mensajeId/adjuntos/:adjuntoId")
  async descargar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("mensajeId") mensajeId: string,
    @Param("adjuntoId") adjuntoId: string,
  ): Promise<StreamableFile> {
    const a = await this.lectura.descargar(sesion, alcanceDe(req.acceso), clienteId, mensajeId, adjuntoId);
    return new StreamableFile(a.bytes, {
      type: mimeSeguro(a.mime),
      disposition: disposicionAdjunta(a.nombre),
      length: a.bytes.length,
    });
  }
}
