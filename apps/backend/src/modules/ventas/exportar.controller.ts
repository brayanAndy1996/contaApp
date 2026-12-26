import { Controller, Get, Header, Inject, Param, Req, StreamableFile } from "@nestjs/common";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { ExportarVentasService } from "./exportar.service.js";

/**
 * Excel de las ventas del periodo (spec 059a, R-6, R-12; modelo: el de compras, 014). Registrado en `VentasModule` ANTES de
 * `VentasController`. Permiso `clientes.ver` y alcance por cliente (ajeno, no asignado e inexistente dan el mismo 404),
 * también con el cliente archivado y en cualquier estado del periodo. No se cachea y su nombre solo lleva el periodo.
 */
@Controller("clientes/:clienteId/periodos/:periodo/ventas")
export class ExportarVentasController {
  constructor(@Inject(ExportarVentasService) private readonly servicio: ExportarVentasService) {}

  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Get("exportar.xlsx")
  async exportar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
  ): Promise<StreamableFile> {
    const { nombre, datos } = await this.servicio.exportar(sesion, alcanceDe(req.acceso), clienteId, periodo);
    return new StreamableFile(datos, {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      disposition: `attachment; filename="${nombre}"`,
      length: datos.length,
    });
  }
}
