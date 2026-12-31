import { Module } from "@nestjs/common";
import { AtencionBuzonService } from "./atencion.service.js";
import { AutorizacionBuzonService } from "./autorizacion.service.js";
import { BandejaController } from "./bandeja.controller.js";
import { BandejaBuzonService } from "./bandeja.service.js";
import { BuzonController } from "./buzon.controller.js";
import { LecturaBuzonService } from "./lectura.service.js";
import { SolicitudBuzonService } from "./solicitud.service.js";

/**
 * Buzón SOL del cliente (spec 023): «Revisar ahora», lectura, «Abrir» y descarga de adjuntos; la bandeja con la atención (spec 024) y la casilla de lectura completa (spec 075).
 * BD, `Encolador` y storage llegan de los módulos globales.
 */
@Module({
  controllers: [BuzonController, BandejaController],
  providers: [SolicitudBuzonService, LecturaBuzonService, BandejaBuzonService, AtencionBuzonService, AutorizacionBuzonService],
})
export class BuzonModule {}
