import { Inject, Injectable } from "@nestjs/common";
import {
  envioEnCurso,
  fijarEstadoPeriodoVentas,
  type Alcance,
  type ContappDb,
  type EstadoPeriodoCompras,
  type EstadoPeriodoVenta,
  type EstadoPeriodoVentas,
  type Tx,
} from "@contapp/db";
import type { EstadoPeriodoRespuesta, ReabrirPeriodo } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { autoresDe, autorDe } from "../compras/autor.js";
import { EnviosError, traducirReabrir } from "../envios/errores.js";
import { exigirCliente, periodoSinFuturoDe } from "./apoyo.js";
import { VentasError } from "./errores.js";

const PERMISO_APROBAR_GENERAR = "sire.aprobar_generar";

/** `{ estado, por, autor, en }`: quién (id y autor con nombre) y cuándo marcó el periodo (`null` mientras nadie lo haya marcado). */
export async function aRespuestaEstado(tx: Tx, e: EstadoPeriodoVenta): Promise<EstadoPeriodoRespuesta> {
  const autores = await autoresDe(tx, [e.marcadoPor]);
  return {
    estado: e.estado,
    por: e.marcadoPor,
    autor: autorDe(autores, e.marcadoPor),
    en: e.marcadoEn === null ? null : e.marcadoEn.toISOString(),
  };
}

/**
 * Estado del periodo de ventas (spec 012b, P-1, D5; modelo: `PeriodoComprasService` de 014): marcar `revisado`
 * (`sire.clasificar`, solo desde `abierto`) y reabrir (`sire.aprobar_generar`, solo desde el estado que vio quien lo pide,
 * `revisado`, `generado` o `enviado`). Ambos son compare-and-set sobre `venta_periodo`: si el estado ya no es el esperado, 409
 * `estado_invalido` y no cambia nada. `generado` lo fija el worker de 012b y `enviado` el de 032. Spec 032: reabrir con un envío no
 * final del libro es 409 `envio_en_curso` (R-7, D-16) y desde `enviado` exige `confirmarEnviado: true` (U-3; 409
 * `requiere_confirmacion_enviado`), como en compras. No toman el advisory del libro (el `FOR UPDATE` de la fila
 * los serializa con las escrituras, que la leen `FOR SHARE`), no crean versiones ni tocan las ventas.
 */
@Injectable()
export class EstadoVentasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  revisar(sesion: SesionResuelta, alcance: Alcance, clienteId: string, periodo: string): Promise<EstadoPeriodoRespuesta> {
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
    hacia: EstadoPeriodoVentas,
    /** Quien reabre confirmó el aviso de «SUNAT ya tiene esa versión» (U-3). */
    confirmadoEnviado = false,
  ): Promise<EstadoPeriodoRespuesta> {
    const periodo = periodoSinFuturoDe(periodoCrudo);
    const ctx = contextoDe(sesion);
    try {
      return await this.db.withTenant(ctx, async (tx) => {
        await exigirCliente(tx, clienteId, alcance, true);
        if (hacia === "abierto" && desde.some((o) => o === "generado" || o === "enviado")) {
          // R-7 antes que el compare-and-set: el periodo de un envío en curso siempre está `generado` (D-16).
          if ((await envioEnCurso(tx, { clienteId, periodo, libro: "ventas" })) !== null) throw new EnviosError("envio_en_curso");
          if (desde.includes("enviado") && !confirmadoEnviado) throw new EnviosError("requiere_confirmacion_enviado");
        }
        for (const origen of desde) {
          // `venta_periodo` ya admite `enviado` (0102); el tipo de `packages/db` para ventas aún no lo lista.
          const nuevo = await fijarEstadoPeriodoVentas(tx, clienteId, periodo, origen as EstadoPeriodoVentas, hacia, ctx.userId);
          if (nuevo !== null) return await aRespuestaEstado(tx, nuevo);
        }
        throw new VentasError("estado_invalido");
      });
    } catch (e) {
      throw traducirReabrir(e);
    }
  }
}
