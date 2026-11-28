import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req, StreamableFile } from "@nestjs/common";
import type { DetalleVentaDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { LupaVentasService } from "./lupa.service.js";

/**
 * Lupa de ventas (spec 034, D-1). Leer y descargar: `clientes.ver`. El alcance lo exige `ClienteScopeGuard` (`:clienteId`) y la
 * venta, el servicio: todo lo ajeno, inexistente o mal formado da el mismo 404. Va ANTES de `VentasController` en `VentasModule`.
 */
@Controller("clientes/:clienteId/periodos/:periodo/ventas")
export class LupaVentasController {
  constructor(@Inject(LupaVentasService) private readonly servicio: LupaVentasService) {}

  /** 200 `DetalleVentaDto`; 404 si la venta es de otro cliente, periodo o estudio. Las glosas y razones sociales viajan como texto. */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Header("X-Content-Type-Options", "nosniff")
  @Get(":ventaId/detalle")
  detalle(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
  ): Promise<DetalleVentaDto> {
    return this.servicio.detalle(sesion, alcanceDe(req.acceso), clienteId, periodo, ventaId);
  }

  /**
   * Los bytes guardados como ADJUNTO, `application/xml` y `nosniff`: un XML con `<script>` en la glosa jamás se interpreta como
   * HTML en el navegador. Sin XML, 404.
   */
  @Permiso("clientes.ver")
  @Header("Cache-Control", "no-store")
  @Header("X-Content-Type-Options", "nosniff")
  @Get(":ventaId/xml")
  async descargar(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
  ): Promise<StreamableFile> {
    const { nombre, bytes } = await this.servicio.descargar(sesion, alcanceDe(req.acceso), clienteId, periodo, ventaId);
    return new StreamableFile(bytes, {
      type: "application/xml",
      disposition: `attachment; filename="${nombre}"`,
      length: bytes.length,
    });
  }

  /**
   * HU-22: el XML crudo del comprobante (≤ 1 MiB: más es 413 antes del controlador). 200 con el detalle ya completo. Cualquier estado
   * del periodo; cliente archivado: 409. 422 `xml_invalido` | `xml_incompleto` | `xml_ajeno`, 409 `xml_existente`.
   */
  @Permiso("sire.clasificar")
  @Post(":ventaId/xml")
  @HttpCode(200)
  subir(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<DetalleVentaDto> {
    return this.servicio.subir(sesion, alcanceDe(req.acceso), clienteId, periodo, ventaId, cuerpo);
  }
}
