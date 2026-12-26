import { Controller, Get, Inject, Param, Query, Req } from "@nestjs/common";
import type { TotalesCompras } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { TotalesComprasService } from "./totales.service.js";

/**
 * Totales al pie de la grilla (spec 058, R-2). Se registra ANTES de `ComprasController` en `ComprasModule`: su `GET :compraId` capturaría
 * `totales`. Los filtros son los del listado; `cursor`, `limite`, `orden` y `sentido` no cuentan. Errores: los del resumen.
 */
@Controller("clientes/:clienteId/periodos/:periodo/compras")
export class TotalesComprasController {
  constructor(@Inject(TotalesComprasService) private readonly servicio: TotalesComprasService) {}

  @Permiso("clientes.ver")
  @Get("totales")
  totales(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Query() query: unknown,
  ): Promise<TotalesCompras> {
    return this.servicio.totales(sesion, alcanceDe(req.acceso), clienteId, periodo, query);
  }
}
