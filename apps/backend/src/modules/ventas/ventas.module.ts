import { Module } from "@nestjs/common";
import { CorreccionVentasController } from "./correccion.controller.js";
import { CorreccionVentasService } from "./correccion.service.js";
import { CruceVentasController } from "./cruce.controller.js";
import { CruceVentasService } from "./cruce.service.js";
import { EstadoVentasService } from "./estado.service.js";
import { ExclusionVentasService } from "./exclusion.service.js";
import { ExportarVentasController } from "./exportar.controller.js";
import { ExportarVentasService } from "./exportar.service.js";
import { ImportarPropuestaService } from "./importar-propuesta.service.js";
import { LupaVentasController } from "./lupa.controller.js";
import { LupaVentasService } from "./lupa.service.js";
import { VentasController } from "./ventas.controller.js";
import { VentasService } from "./ventas.service.js";

/** Ventas del periodo (spec 013, D2, D5 a D11; 012b: estado del periodo y exclusión; 059b: corrección de montos). La BD y el `Encolador` llegan de los módulos globales. */
@Module({
  // La lupa, el cruce y el Excel van ANTES: sus rutas no deben quedar bajo las `:ventaId/...` de `VentasController`.
  controllers: [LupaVentasController, CruceVentasController, ExportarVentasController, CorreccionVentasController, VentasController],
  providers: [
    LupaVentasService,
    CruceVentasService,
    ExportarVentasService,
    VentasService,
    ImportarPropuestaService,
    EstadoVentasService,
    ExclusionVentasService,
    CorreccionVentasService,
  ],
})
export class VentasModule {}
