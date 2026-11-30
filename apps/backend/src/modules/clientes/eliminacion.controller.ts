import { Body, Controller, Delete, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { ClienteDto, EliminacionClienteDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso } from "../acceso/guards/decoradores.js";
import { EliminacionService } from "./eliminacion.service.js";

/**
 * Eliminación definitiva de un cliente archivado (spec 037). `PermisoGuard` exige `clientes.archivar` y `ClienteScopeGuard` el alcance
 * (404 uniforme); que además sea Dueño activo lo exige la función SQL (403). No hay GET: el estado viaja en `ClienteDto.eliminacion`.
 * `Cache-Control: no-store` lo pone el middleware global de `crearApp`.
 */
@Controller("clientes")
export class EliminacionController {
  constructor(@Inject(EliminacionService) private readonly servicio: EliminacionService) {}

  @Permiso("clientes.archivar")
  @Post(":clienteId/eliminacion")
  @HttpCode(200)
  solicitar(
    @Sesion() sesion: SesionResuelta,
    @Param("clienteId") clienteId: string,
    @Body() cuerpo: unknown,
  ): Promise<EliminacionClienteDto> {
    return this.servicio.solicitar(sesion, clienteId, cuerpo);
  }

  @Permiso("clientes.archivar")
  @Delete(":clienteId/eliminacion")
  cancelar(@Sesion() sesion: SesionResuelta, @Param("clienteId") clienteId: string): Promise<ClienteDto> {
    return this.servicio.cancelar(sesion, clienteId);
  }
}
