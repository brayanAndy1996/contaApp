import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Put, Query } from "@nestjs/common";
import type { HistorialCatalogoDto, ProveedorGlobalDto, SenalCatalogoDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion, SinEstudio } from "../auth/guards/decoradores.js";
import { SoloPlataforma } from "../acceso/guards/decoradores.js";
import { CatalogoService } from "./catalogo.service.js";

/**
 * Catálogo global de proveedores (spec 033, D-3, D-4): solo el super-admin. Todas las rutas son `@SinEstudio` + `@SoloPlataforma` (sesión
 * viva, sin estudio; el alta en `admin_plataforma` la revalidan el servicio y las funciones SQL en cada llamada); un usuario de estudio
 * recibe 403. `senales` es estática y va ANTES de `:ruc`. Todo `no-store`. El nombre de la clase no repite el de ningún otro controlador.
 */
@Controller("plataforma/catalogo")
@SinEstudio()
@SoloPlataforma()
export class CatalogoController {
  constructor(@Inject(CatalogoService) private readonly servicio: CatalogoService) {}

  @Header("Cache-Control", "no-store")
  @Get()
  listar(@Sesion() s: SesionResuelta, @Query() consulta: unknown): Promise<{ proveedores: ProveedorGlobalDto[] }> {
    return this.servicio.listar(s, consulta);
  }

  @Header("Cache-Control", "no-store")
  @Get("senales")
  senales(@Sesion() s: SesionResuelta, @Query() consulta: unknown): Promise<{ senales: SenalCatalogoDto[] }> {
    return this.servicio.senales(s, consulta);
  }

  @Header("Cache-Control", "no-store")
  @Post()
  @HttpCode(201)
  crear(@Sesion() s: SesionResuelta, @Body() cuerpo: unknown): Promise<ProveedorGlobalDto> {
    return this.servicio.crear(s, cuerpo);
  }

  @Header("Cache-Control", "no-store")
  @Put(":ruc")
  @HttpCode(200)
  editar(@Sesion() s: SesionResuelta, @Param("ruc") ruc: string, @Body() cuerpo: unknown): Promise<ProveedorGlobalDto> {
    return this.servicio.editar(s, ruc, cuerpo);
  }

  @Header("Cache-Control", "no-store")
  @Get(":ruc/historial")
  historial(
    @Sesion() s: SesionResuelta,
    @Param("ruc") ruc: string,
    @Query() consulta: unknown,
  ): Promise<{ items: HistorialCatalogoDto[] }> {
    return this.servicio.historial(s, ruc, consulta);
  }
}
