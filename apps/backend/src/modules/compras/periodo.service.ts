import { Inject, Injectable } from "@nestjs/common";
import { envioEnCurso, fijarEstadoPeriodo, type Alcance, type ContappDb, type EstadoPeriodoCompra, type EstadoPeriodoCompras, type Tx } from "@contapp/db";
import type { EstadoPeriodoRespuesta, ReabrirPeriodo } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { AccesoError } from "../acceso/errores.js";
import { exigirCliente, periodoDe } from "./apoyo.js";
import { autoresDe, autorDe, type Autores } from "./autor.js";
import { EnviosError, traducirReabrir } from "../envios/errores.js";
import { ComprasError } from "./errores.js";

const PERMISO_APROBAR_GENERAR = "sire.aprobar_generar";

/** `{ estado, por, autor, en }`: quién (id y autor con nombre) y cuándo marcó el periodo (`null` mientras nadie lo haya marcado). */
export function aRespuestaEstado(e: EstadoPeriodoCompra, autores?: Autores): EstadoPeriodoRespuesta {
  return {
    estado: e.estado,
    por: e.marcadoPor,
    ...(autores === undefined ? {} : { autor: autorDe(autores, e.marcadoPor) }),
    en: e.marcadoEn === null ? null : e.marcadoEn.toISOString(),
  } as EstadoPeriodoRespuesta;
}

/** Lo mismo con el autor resuelto en la transacción dada (una consulta, D-12). */
export async function respuestaEstado(tx: Tx, e: EstadoPeriodoCompra): Promise<EstadoPeriodoRespuesta> {
  return aRespuestaEstado(e, await autoresDe(tx, [e.marcadoPor]));
}

/**
 * Estado del periodo (spec 014, D-9, DU-4): marcar `revisado` (`sire.clasificar`, solo desde `abierto`) y reabrir
 * (`sire.aprobar_generar`, solo desde el estado que vio quien lo pide, `revisado`, `generado` o `enviado`: DU-23, P-10). Ambos son
 * compare-and-set sobre `compra_periodo`: si el estado ya no es el esperado, 409 `estado_invalido` y no cambia nada. `generado` lo
 * fija 012b y `enviado` el worker de 032. No crean versiones ni entran en deshacer.
 * Spec 032: reabrir un periodo `generado` o `enviado` con un envío no final del libro es 409 `envio_en_curso` (R-7, antes de
 * `estado_invalido`, D-16; el trigger de BD cierra la carrera con `confirmar`); desde `enviado` (SUNAT ya tiene esa versión) exige
 * `confirmarEnviado: true` (U-3: 409 `requiere_confirmacion_enviado`).
 */
@Injectable()
export class PeriodoComprasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  revisar(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodo: string,
  ): Promise<EstadoPeriodoRespuesta> {
    return this.cambiar(sesion, alcance, clienteId, periodo, ["abierto"], "revisado");
  }

  reabrir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    estadoVisto: ReabrirPeriodo["estadoVisto"],
    confirmarEnviado?: ReabrirPeriodo["confirmarEnviado"],
  ): Promise<EstadoPeriodoRespuesta> {
    if (!permisos.has(PERMISO_APROBAR_GENERAR)) throw new AccesoError("permiso_denegado");
    return this.cambiar(sesion, alcance, clienteId, periodo, [estadoVisto], "abierto", confirmarEnviado === true);
  }

  private async cambiar(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    desde: readonly EstadoPeriodoCompras[],
    hacia: EstadoPeriodoCompras,
    /** Quien reabre confirmó el aviso de «SUNAT ya tiene esa versión» (U-3). */
    confirmadoEnviado = false,
  ): Promise<EstadoPeriodoRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const ctx = contextoDe(sesion);
    try {
      return await this.db.withTenant(ctx, async (tx) => {
        await exigirCliente(tx, clienteId, alcance, true);
        if (hacia === "abierto" && desde.some((o) => o === "generado" || o === "enviado")) {
          // R-7 antes que el compare-and-set: el periodo de un envío en curso siempre está `generado` (D-16).
          if ((await envioEnCurso(tx, { clienteId, periodo, libro: "compras" })) !== null) throw new EnviosError("envio_en_curso");
          if (desde.includes("enviado") && !confirmadoEnviado) throw new EnviosError("requiere_confirmacion_enviado");
        }
        for (const origen of desde) {
          const nuevo = await fijarEstadoPeriodo(tx, clienteId, periodo, origen, hacia, ctx.userId);
          if (nuevo !== null) return await respuestaEstado(tx, nuevo);
        }
        throw new ComprasError("estado_invalido");
      });
    } catch (e) {
      throw traducirReabrir(e);
    }
  }
}
