import { Module } from "@nestjs/common";
import { EstadoVentasService } from "./estado.service.js";
import { ExclusionVentasService } from "./exclusion.service.js";
import { ImportarPropuestaService } from "./importar-propuesta.service.js";
import { LupaVentasController } from "./lupa.controller.js";
import { LupaVentasService } from "./lupa.service.js";
import { VentasController } from "./ventas.controller.js";
import { VentasService } from "./ventas.service.js";

/** Ventas del periodo (spec 013, D2, D5 a D11; 012b: estado del periodo y exclusión). La BD y el `Encolador` llegan de los módulos globales. */
@Module({
  // La lupa va ANTES: sus rutas `:ventaId/...` no deben quedar bajo las de `VentasController`.
  controllers: [LupaVentasController, VentasController],
  providers: [LupaVentasService, VentasService, ImportarPropuestaService, EstadoVentasService, ExclusionVentasService],
})
export class VentasModule {}
