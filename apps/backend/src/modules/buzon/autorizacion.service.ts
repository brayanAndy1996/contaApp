import { Inject, Injectable } from "@nestjs/common";
import { BuzonRepoError, fijarLecturaCompleta, leerLecturaCompleta, type Alcance, type ContappDb } from "@contapp/db";
import { lecturaCompletaSchema, type LecturaBuzonDto } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { exigirCliente } from "./apoyo.js";
import { BuzonError } from "./errores.js";
import { aLecturaBuzonDto } from "./mapeo.js";

/**
 * Casilla «Activar buzón» del cliente (spec 075, A-2, A-3): autorización para que ContApp abra también los mensajes no leídos. Solo
 * guarda la decisión; no encola nada ni llama a SUNAT. Quién y cuándo los pone la BD con el usuario del `withTenant`, y la auditoría
 * (antes y después) el trigger de 0117.
 */
@Injectable()
export class AutorizacionBuzonService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  /**
   * `PUT /clientes/:clienteId/buzon/lectura-completa`. Activar sin `confirmo` es 400 `confirmacion_requerida`; activar un cliente
   * archivado, 409 `cliente_archivado`. Desactivar se permite siempre.
   */
  async fijar(sesion: SesionResuelta, alcance: Alcance, clienteCrudo: string, cuerpo: unknown): Promise<LecturaBuzonDto> {
    const b = lecturaCompletaSchema.safeParse(cuerpo);
    if (!b.success) {
      if (b.error.issues.some((i) => i.message === "confirmacion_requerida")) throw new BuzonError("confirmacion_requerida");
      throw new AccesoError("solicitud_invalida");
    }
    const clienteId = clienteCrudo.toLowerCase();
    try {
      return await this.db.withTenant(contextoDe(sesion), async (tx) => {
        // T14-2: revocar la autorización siempre es posible (también en un archivado); activar un archivado sigue en 409.
        await exigirCliente(tx, clienteId, alcance, b.data.activa);
        await fijarLecturaCompleta(tx, clienteId, b.data.activa);
        const lectura = await leerLecturaCompleta(tx, clienteId);
        if (lectura === null) throw new AccesoError("no_encontrado");
        return aLecturaBuzonDto(lectura);
      });
    } catch (e) {
      if (e instanceof BuzonRepoError && e.codigo === "P0002") throw new AccesoError("no_encontrado");
      throw e;
    }
  }
}
