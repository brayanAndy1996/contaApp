import { Inject, Injectable } from "@nestjs/common";
import { idsDelFiltro, leerLoteParaResumen, type Alcance, type ContappDb } from "@contapp/db";
import { MontoFueraDeRangoError, montosPorConfirmar, resumirCompras } from "@contapp/domain";
import { totalesComprasQuerySchema, type TotalesCompras } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { aCompraResumen, cadenas, cero, sumar, TAMANO_LOTE, tiposCambioDe } from "./acumulado.js";
import { exigirCliente, periodoDe } from "./apoyo.js";
import { ComprasError } from "./errores.js";
import { seleccionDe } from "./filtros.js";

/**
 * Totales al pie de la grilla (spec 058, R-2, CA-1, CA-2): todas las compras que muestra el listado con esos filtros, estén o no cargadas,
 * sumadas con la misma función del resumen. `n` las cuenta todas; `sinConvertir` dice cuántas de ellas no suman por no tener tipo de
 * cambio, y `porConfirmar`, cuántas de las que suman se convirtieron de dólares y faltan confirmar.
 */
@Injectable()
export class TotalesComprasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  async totales(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    query: unknown,
  ): Promise<TotalesCompras> {
    const periodo = periodoDe(periodoCrudo);
    const filtros = totalesComprasQuerySchema.safeParse(query);
    if (!filtros.success) throw new AccesoError("solicitud_invalida");
    // Una foto: los ids y sus montos son del mismo instante.
    return this.db.withTenant({ ...contextoDe(sesion), foto: true }, async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const ids = await idsDelFiltro(tx, clienteId, periodo, seleccionDe(filtros.data));
      let casilleros = cero();
      let porConfirmar = 0;
      let sinConvertir = 0;
      try {
        for (let i = 0; i < ids.length; i += TAMANO_LOTE) {
          const lote = await leerLoteParaResumen(tx, clienteId, periodo, null, TAMANO_LOTE, ids.slice(i, i + TAMANO_LOTE));
          // El filtro ya separó las excluidas: en su vista suman, así que para `resumirCompras` van como cualquier otra.
          const r = resumirCompras(lote.map((c) => aCompraResumen({ ...c, excluida: false })), tiposCambioDe(lote));
          casilleros = sumar(casilleros, r.casilleros.vigente);
          const fuera = new Set(r.filasSinConvertir);
          sinConvertir += fuera.size;
          porConfirmar += lote.filter((c) => montosPorConfirmar(c) && !fuera.has(c.id)).length;
        }
        return { n: ids.length, casilleros: cadenas(casilleros), porConfirmar, sinConvertir };
      } catch (e) {
        if (e instanceof MontoFueraDeRangoError) throw new ComprasError("resumen_fuera_de_rango");
        throw e;
      }
    });
  }
}
