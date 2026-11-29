import { Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import type { CruceVentasDto, SolicitudCruceDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { CruceVentasService } from "./cruce.service.js";

/**
 * Cruce de las ventas con los emitidos en SOL (spec 035, D-6). Solicitar: `sire.descargar`; leer: `clientes.ver`. El permiso lo exige
 * `PermisoGuard` y el alcance, `ClienteScopeGuard` (`:clienteId`: ajeno, no asignado, de otro estudio e inexistente dan el mismo 404).
 * Todo `no-store`. Va ANTES de `VentasController` en `VentasModule`.
 */
@Controller("clientes/:clienteId/periodos/:periodo/ventas/cruce-sol")
export class CruceVentasController {
  constructor(@Inject(CruceVentasService) private readonly servicio: CruceVentasService) {}

  /** 202 `{ trabajoId }`: el del trabajo nuevo o el vivo del mismo cliente y periodo (dedupe de 008). Solo encola: no llama a SOL. */
  @Permiso("sire.descargar")
  @Header("Cache-Control", "no-store")
  @Post()
  @HttpCode(202)
  solicitar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
  ): Promise<SolicitudCruceDto> {
    return this.servicio.solicitar(sesion, alcanceDe(req.acceso), clienteId, periodo);
  }

  /** 200 `CruceVentasDto`: `sin_cruce` o el último cruce con lo que falta en las ventas actuales y lo anulado aparte. */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Get()
  leer(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
  ): Promise<CruceVentasDto> {
    return this.servicio.leer(sesion, alcanceDe(req.acceso), clienteId, periodo);
  }
}
