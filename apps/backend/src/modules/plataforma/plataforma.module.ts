import { Module } from "@nestjs/common";
import { CatalogoController } from "./catalogo.controller.js";
import { CatalogoService } from "./catalogo.service.js";
import { PlataformaController } from "./plataforma.controller.js";
import { PlataformaService } from "./plataforma.service.js";

/** Planes, estudios y suscripciones del super-admin (spec 006, D5, D13) y su catálogo global de proveedores (033). `DB` lo aporta `NucleoModule` (global). */
@Module({
  controllers: [PlataformaController, CatalogoController],
  providers: [PlataformaService, CatalogoService],
})
export class PlataformaModule {}
