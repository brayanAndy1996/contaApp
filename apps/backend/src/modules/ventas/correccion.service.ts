import { Inject, Injectable } from "@nestjs/common";
import {
  corregirVenta as guardarCorreccion,
  leerClienteDto,
  leerVersionesVenta,
  ponerVentaEnCero,
  VentasRepoError,
  volverVentaAlOriginal,
  type Alcance,
  type ContappDb,
  type DatosVersionVenta,
  type Tx,
  type VentaFila,
} from "@contapp/db";
import {
  corregirVenta,
  erroresDeFilaVenta,
  ventaAFila,
  type CabeceraTxt,
  type MontosVenta,
  type RechazoCorreccionVenta,
} from "@contapp/domain";
import {
  corregirVentaSchema,
  ponerVentaEnCeroSchema,
  vistaCorregirVentaSchema,
  volverVentaAlOriginalSchema,
  type VentaDto,
  type VersionesVenta,
  type VistaCorregirVentaRespuesta,
} from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { autorDe, autoresDe } from "../compras/autor.js";
import { aVentaDto, exigirCliente, exigirEscrituraVentas, periodoDe, ventaDelPeriodo } from "./apoyo.js";
import { VentasError } from "./errores.js";

/** SQLSTATE `unique_violation`: `versionBase` ya no es la vigente (la única de 0115, última barrera). */
const UNICA_VIOLADA = "23505";

/** Desborde de NUMERIC(14,2): es un cuerpo que no se puede guardar; el resto son códigos propios. */
const rechazoHttp = (r: RechazoCorreccionVenta): Error =>
  r === "fuera_de_rango" ? new AccesoError("solicitud_invalida") : new VentasError(r);

function exigirNoExcluida(venta: VentaFila): void {
  if (venta.exclusion !== null) throw new VentasError("venta_excluida");
}

function exigirVersion(venta: VentaFila, versionBase: number): void {
  if (venta.version !== versionBase) throw new VentasError("version_obsoleta");
}

const montosDe = (v: MontosVenta): MontosVenta => ({
  baseGravada: v.baseGravada,
  igv: v.igv,
  exonerada: v.exonerada,
  inafecta: v.inafecta,
  isc: v.isc,
  icbper: v.icbper,
  otros: v.otros,
  total: v.total,
});

/** La última barrera de la BD: una versión ya usada es `version_obsoleta`. */
async function guardar(escritura: Promise<void>): Promise<void> {
  try {
    await escritura;
  } catch (e) {
    if (e instanceof VentasRepoError && e.codigo === UNICA_VIOLADA) throw new VentasError("version_obsoleta");
    throw e;
  }
}

/** Comprueba la venta releída y escribe la versión siguiente. */
type Escritura = (tx: Tx, venta: VentaFila, datos: DatosVersionVenta) => Promise<void>;

/**
 * Corregir los montos de una venta, ponerla en 0.00, volver al original e historial (spec 059b, R-7 a R-12). Orden: 400 (periodo y
 * cuerpo) -> guards (permiso, cliente) -> 409 `cliente_archivado` -> advisory del libro y estado del periodo (409 `periodo_generado`,
 * 403 `periodo_revisado`) -> 404 de la venta -> 409 `venta_excluida`, `venta_en_dolares` (solo corregir), `version_obsoleta` -> 400
 * `sin_cambios`. Nada leído antes del bloqueo decide. La auditoría la escribe el trigger de 0115. Ningún monto va a errores ni logs.
 */
@Injectable()
export class CorreccionVentasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  async corregir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
    cuerpo: unknown,
  ): Promise<VentaDto> {
    const periodo = periodoDe(periodoCrudo);
    const valor = corregirVentaSchema.safeParse(cuerpo);
    if (!valor.success) throw new AccesoError("solicitud_invalida");
    const { versionBase, montos } = valor.data;
    return this.escribir(sesion, alcance, permisos, clienteId, periodo, ventaCruda, versionBase, async (tx, venta, datos) => {
      const r = corregirVenta(venta, montos);
      // Los dólares van antes que la versión; «sin cambios» y el desborde, después.
      if (!r.ok && r.rechazo === "venta_en_dolares") throw rechazoHttp(r.rechazo);
      exigirVersion(venta, versionBase);
      if (!r.ok) throw rechazoHttp(r.rechazo);
      await guardar(guardarCorreccion(tx, { ...datos, montos: r.montos }));
    });
  }

  async cero(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
    cuerpo: unknown,
  ): Promise<VentaDto> {
    const periodo = periodoDe(periodoCrudo);
    const valor = ponerVentaEnCeroSchema.safeParse(cuerpo);
    if (!valor.success) throw new AccesoError("solicitud_invalida");
    const { versionBase } = valor.data;
    return this.escribir(sesion, alcance, permisos, clienteId, periodo, ventaCruda, versionBase, async (tx, venta, datos) => {
      exigirVersion(venta, versionBase);
      const enCero = Object.values(ventaAFila({ ...venta, excluida: false }).montos).every((m) => m.esCero());
      if (enCero) throw new VentasError("sin_cambios");
      await guardar(ponerVentaEnCero(tx, datos));
    });
  }

  async original(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
    cuerpo: unknown,
  ): Promise<VentaDto> {
    const periodo = periodoDe(periodoCrudo);
    const valor = volverVentaAlOriginalSchema.safeParse(cuerpo);
    if (!valor.success) throw new AccesoError("solicitud_invalida");
    const { versionBase } = valor.data;
    return this.escribir(sesion, alcance, permisos, clienteId, periodo, ventaCruda, versionBase, async (tx, venta, datos) => {
      exigirVersion(venta, versionBase);
      if (!venta.corregida) throw new VentasError("sin_cambios");
      await guardar(volverVentaAlOriginal(tx, datos));
    });
  }

  /** Los mismos rechazos que `corregir` salvo `version_obsoleta`; no bloquea ni escribe. */
  async vista(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
    cuerpo: unknown,
  ): Promise<VistaCorregirVentaRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const valor = vistaCorregirVentaSchema.safeParse(cuerpo);
    if (!valor.success) throw new AccesoError("solicitud_invalida");
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirEscrituraVentas(tx, alcance, permisos, clienteId, periodo, { bloquear: false });
      const venta = await ventaDelPeriodo(tx, clienteId, periodo, ventaCruda);
      exigirNoExcluida(venta);
      const r = corregirVenta(venta, valor.data.montos);
      if (!r.ok) throw rechazoHttp(r.rechazo);
      const cliente = await leerClienteDto(tx, clienteId);
      if (cliente === null) throw new AccesoError("no_encontrado");
      // La misma cabecera que arman el previo y el worker.
      const cabecera: CabeceraTxt = {
        rucDeclarante: cliente.ruc,
        periodo,
        libro: "ventas",
        ...(cliente.razonSocial === "" ? {} : { razonSocialDeclarante: cliente.razonSocial }),
      };
      const errores = erroresDeFilaVenta(cabecera, ventaAFila({ ...venta, ...r.montos, excluida: false }));
      return {
        antes: montosDe(venta),
        despues: montosDe(r.montos),
        bloqueos: errores.map(({ codigo, campo, explicacion }) => ({ codigo, campo, explicacion })),
        avisos: [...r.avisos],
      };
    });
  }

  /** La 1 (lo guardado) y sus correcciones; también con la venta excluida, el periodo cerrado o el cliente archivado. */
  async versiones(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
  ): Promise<VersionesVenta> {
    const periodo = periodoDe(periodoCrudo);
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const venta = await ventaDelPeriodo(tx, clienteId, periodo, ventaCruda);
      const versiones = await leerVersionesVenta(tx, clienteId, periodo, venta.id);
      const autores = await autoresDe(
        tx,
        versiones.map((v) => v.usuarioId),
      );
      return {
        version: versiones.at(-1)!.n,
        versiones: versiones.map((v) => ({
          n: v.n,
          accion: v.accion,
          montos: v.montos,
          autor: autorDe(autores, v.usuarioId),
          en: v.creadaEn.toISOString(),
        })),
      };
    });
  }

  /** Bloqueo, relectura, rechazos e inserción en una sola transacción; devuelve la venta como quedó. */
  private async escribir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    ventaCruda: string,
    versionBase: number,
    escritura: Escritura,
  ): Promise<VentaDto> {
    const ctx = contextoDe(sesion);
    const fila = await this.db.withTenant(ctx, async (tx) => {
      await exigirEscrituraVentas(tx, alcance, permisos, clienteId, periodo);
      const venta = await ventaDelPeriodo(tx, clienteId, periodo, ventaCruda);
      exigirNoExcluida(venta);
      await escritura(tx, venta, { clienteId, periodo, ventaId: venta.id, versionBase, usuarioId: ctx.userId });
      return ventaDelPeriodo(tx, clienteId, periodo, venta.id);
    });
    return aVentaDto(fila);
  }
}
