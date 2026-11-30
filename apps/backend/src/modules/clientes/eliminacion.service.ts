import { Inject, Injectable } from "@nestjs/common";
import {
  AccesoRepoError,
  cancelarEliminacion,
  EliminacionError,
  leerClienteDto,
  solicitarEliminacion,
  type ContappDb,
} from "@contapp/db";
import { solicitarEliminacionSchema, type ClienteDto, type EliminacionClienteDto } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "./contexto.js";
import { EliminacionHttpError } from "./errores-eliminacion.js";

/**
 * Rechazos de las funciones SQL de 0095 -> códigos de la API, sin datos de entrada: 42501 (no es Dueño activo) 403,
 * P0002 (ajeno o inexistente) 404, y los motivos de la regla 409/422. Lo demás sube al filtro (500 genérico).
 */
function traducir(e: unknown): never {
  if (e instanceof EliminacionError) throw new EliminacionHttpError(e.motivo);
  if (e instanceof AccesoRepoError) {
    if (e.codigo === "42501") throw new AccesoError("permiso_denegado");
    if (e.codigo === "P0002") throw new AccesoError("no_encontrado");
  }
  throw e;
}

/**
 * Eliminación definitiva de un cliente archivado (spec 037, CA-1 y CA-2). Los guards ya exigieron `clientes.archivar` y el alcance;
 * que el actor sea Dueño activo, que el cliente esté archivado, el RUC y el plazo los valida la BD (funciones acotadas). Aquí solo se
 * valida la forma del cuerpo y se traduce el resultado. Nunca se lee el RUC del cliente ni se tocan credenciales.
 */
@Injectable()
export class EliminacionService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  /** Pide la eliminación o devuelve la pendiente (mismas fechas). */
  async solicitar(sesion: SesionResuelta, clienteId: string, cuerpo: unknown): Promise<EliminacionClienteDto> {
    const r = solicitarEliminacionSchema.safeParse(cuerpo);
    if (!r.success) throw new AccesoError("solicitud_invalida");
    try {
      return await this.db.withTenant(contextoDe(sesion), (tx) => solicitarEliminacion(tx, clienteId, r.data.ruc));
    } catch (e) {
      return traducir(e);
    }
  }

  /** Cancela en plazo y devuelve el cliente archivado (sin `eliminacion`). */
  async cancelar(sesion: SesionResuelta, clienteId: string): Promise<ClienteDto> {
    try {
      const dto = await this.db.withTenant(contextoDe(sesion), async (tx) => {
        await cancelarEliminacion(tx, clienteId);
        return leerClienteDto(tx, clienteId);
      });
      if (dto === null) throw new AccesoError("no_encontrado");
      return dto;
    } catch (e) {
      return traducir(e);
    }
  }
}
