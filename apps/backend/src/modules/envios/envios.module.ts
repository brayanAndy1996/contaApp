import { Module } from "@nestjs/common";
import { EnviosComprasController, EnviosVentasController } from "./envios.controller.js";
import { EnviosService } from "./envios.service.js";

/**
 * Envío a SUNAT y seguimiento del ticket (spec 032): preparar, confirmar, verificar, historial, detalle y reporte de compras y de
 * ventas. La BD, el `Encolador` y el storage llegan de los módulos globales. Va ANTES de `ComprasModule` y `VentasModule` en
 * `AppModule`: sus rutas con un parámetro (`GET :compraId`) capturarían `envios` si se registraran primero.
 */
@Module({
  controllers: [EnviosComprasController, EnviosVentasController],
  providers: [EnviosService],
})
export class EnviosModule {}
