import { Body, Controller, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { accesoDe } from "./compras-acciones.controller.js";
import { ImportarPropuestaComprasService, type VistaPreviaCompras } from "./importar-propuesta.service.js";

/**
 * «Importar propuesta» de compras con el archivo real del SIRE (spec 044, A3). Permiso `sire.descargar` (el de la descarga) en
 * `PermisoGuard`; alcance en `ClienteScopeGuard` (`:clienteId` ajeno, no asignado o inexistente: el mismo 404). El cuerpo es el
 * archivo crudo (`application/octet-stream`, ≤ 8 MB, analizado en `crearApp`): llega como `Buffer` y nada de él se registra.
 * Rutas estáticas `importar/*` (solo `POST`): no chocan con `GET :compraId`.
 */
@Controller("clientes/:clienteId/periodos/:periodo/compras/importar")
export class ImportarPropuestaComprasController {
  constructor(@Inject(ImportarPropuestaComprasService) private readonly servicio: ImportarPropuestaComprasService) {}

  /** 200 `{ filas, validas, conError }` sin escribir nada. */
  @Permiso("sire.descargar")
  @Post("vista-previa")
  @HttpCode(200)
  vistaPrevia(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Body() cuerpo: unknown,
  ): Promise<VistaPreviaCompras> {
    return this.servicio.vistaPrevia(sesion, ...accesoDe(req), clienteId, periodo, cuerpo);
  }

  /** 202 `{ trabajoId }`: guarda el archivo y encola `sire.propuesta.importar`; las compras las escribe el worker. */
  @Permiso("sire.descargar")
  @Post("confirmar")
  @HttpCode(202)
  confirmar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Body() cuerpo: unknown,
  ): Promise<{ trabajoId: string }> {
    return this.servicio.confirmar(sesion, ...accesoDe(req), clienteId, periodo, cuerpo);
  }
}
