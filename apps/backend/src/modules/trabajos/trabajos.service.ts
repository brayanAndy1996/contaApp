import { Inject, Injectable, Optional } from "@nestjs/common";
import { importacionDelCliente, type StorageProvider } from "@contapp/storage";
import {
  clienteVisible,
  leerTrabajo,
  listarTrabajos,
  miembroActual,
  posicion,
  resumenTrabajos,
  transicionar,
  type Alcance,
  type ContappDb,
  type FiltrosTrabajos,
  type TrabajoFila,
  type Tx,
} from "@contapp/db";
import {
  definicionDe,
  publicarEvento,
  TipoDesconocidoError,
  vistaDeFila,
} from "@contapp/queue";
import {
  alcanceEfectivo,
  listarTrabajosQuery,
  type Efectivo,
  type ResumenTrabajos,
  type Rol,
  type TrabajoVista,
} from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { efectivoDe } from "../acceso/efectivo.js";
import { AccesoError } from "../acceso/errores.js";
import { esUuid } from "../clientes/contexto.js";
import { TrabajosError } from "./errores.js";
import { STORAGE } from "../storage/storage.module.js";
import { destinatariosPendientes, NOTIFICADOR, type Notificador } from "../notificaciones/notificador.js";
import { RedisTrabajos } from "./redis.js";

/** Rol y alcance del usuario en el estudio de la sesión, leídos en cada petición (D3 de 005, sin caché). */
export interface Actor {
  usuarioId: string;
  /** Rol de sistema o `'propio'` (030). */
  rol: Rol | "propio";
  alcance: Alcance;
  /** Permisos y alcance efectivos (030: rol de sistema o propio). */
  efectivo: Efectivo;
}

/** Contexto de `withTenant` de una sesión con estudio (los guards ya lo exigieron; falla cerrado si no). */
export function contextoSesion(
  s: Pick<SesionResuelta, "tenantActivo" | "usuarioId" | "estudioRevocado">,
): {
  tenantId: string;
  userId: string;
} {
  if (s.tenantActivo === null || s.estudioRevocado) {
    throw new AccesoError("estudio_requerido");
  }
  return { tenantId: s.tenantActivo, userId: s.usuarioId };
}

/** Membresía ACTIVA del usuario en el estudio del contexto, o null (desactivado o sin membresía). */
export async function actorDe(
  tx: Tx,
  usuarioId: string,
): Promise<Actor | null> {
  const m = await miembroActual(tx, usuarioId);
  if (m === null || m.usuarioId !== usuarioId) return null;
  // 030 (D3): permisos y alcance efectivos; un rol que no se resuelve cuenta como sin membresía (falla cerrado).
  const efectivo = efectivoDe(m);
  if (efectivo === null) return null;
  return {
    usuarioId,
    rol: m.rol as Rol | "propio",
    alcance:
      alcanceEfectivo(efectivo) === "global"
        ? { tipo: "global" }
        : { tipo: "asignado", usuarioId },
    efectivo,
  };
}

/**
 * D9 (precisado en 007b, H-007b-4): cancelan el Dueño y el Administrador, y quien encoló solo si todavía tiene el
 * permiso que el catálogo exige para encolar ese tipo (un rol degradado con la sesión viva ya no cancela). Un tipo
 * que el catálogo no conoce falla cerrado para el creador.
 */
function puedeCancelar(
  a: Actor,
  f: Pick<TrabajoFila, "creadoPor" | "tipo">,
): boolean {
  if (a.efectivo.rolSistema === "dueno" || a.efectivo.rolSistema === "admin") return true;
  if (f.creadoPor !== a.usuarioId) return false;
  try {
    const permiso = definicionDe(f.tipo).permiso;
    return permiso === null || a.efectivo.permisos.has(permiso);
  } catch (e) {
    if (e instanceof TipoDesconocidoError) return false;
    throw e;
  }
}

const vistaDe = (f: TrabajoFila): TrabajoVista =>
  vistaDeFila(f, { estado: f.estado, motivo: f.motivo });

/** Filtros de `GET /trabajos`: `estado` inválido → 400; `clienteId` mal formado → el mismo 404 que uno no visible. */
const ESTADO = listarTrabajosQuery.shape.estado.unwrap();
const CLIENTE_ID = listarTrabajosQuery.shape.clienteId.unwrap();

/**
 * ¿Trae la query la clave en forma de arreglo u objeto (`clave[]=…`, `clave[x]=…`)? El analizador de Express la deja
 * con el nombre literal, así que sin esto el filtro se ignoraría en silencio (H-008-1a-1): cuenta como mal formada.
 */
const anidada = (query: Record<string, unknown>, clave: string): boolean =>
  Object.keys(query).some((k) => k.startsWith(`${clave}[`));

function leerFiltros(query: Record<string, unknown>): FiltrosTrabajos {
  const filtros: FiltrosTrabajos = {};
  if (anidada(query, "estado")) throw new AccesoError("solicitud_invalida");
  if (anidada(query, "clienteId")) throw new AccesoError("no_encontrado");
  if (query.estado !== undefined) {
    const e = ESTADO.safeParse(query.estado);
    if (!e.success) throw new AccesoError("solicitud_invalida");
    filtros.estado = e.data;
  }
  if (query.clienteId !== undefined) {
    const c = CLIENTE_ID.safeParse(query.clienteId);
    if (!c.success) throw new AccesoError("no_encontrado");
    filtros.clienteId = c.data;
  }
  return filtros;
}

/** Lista y cancelación de trabajos (CA-5, CA-7). El estudio sale solo de la sesión; todo dentro de `withTenant`. */
@Injectable()
export class TrabajosService {
  constructor(
    @Inject(DB) private readonly db: Pick<ContappDb, "withTenant">,
    @Inject(RedisTrabajos) private readonly redis: RedisTrabajos,
    // 044: para borrar el archivo temporal de un `sire.propuesta.importar` cancelado (opcional: los dobles de pruebas no lo pasan).
    @Optional() @Inject(STORAGE) private readonly storage?: Pick<StorageProvider, "eliminar">,
    // 032 (D-24): cancelar un trabajo de escritura cierra su envío `pendiente` y avisa al creador (trigger de 0105): aviso en vivo.
    @Optional() @Inject(NOTIFICADOR) private readonly notificador?: Notificador,
  ) {}

  /** Últimos 100 visibles, `creado_en DESC`, con la posición en la cola del estudio para los `en_cola`. */
  listar(
    sesion: SesionResuelta,
    query: Record<string, unknown>,
  ): Promise<TrabajoVista[]> {
    const filtros = leerFiltros(query);
    return this.db.withTenant(contextoSesion(sesion), async (tx) => {
      const actor = await actorDe(tx, sesion.usuarioId);
      if (actor === null) throw new AccesoError("estudio_requerido");
      if (
        filtros.clienteId !== undefined &&
        !(await clienteVisible(tx, filtros.clienteId, actor.alcance))
      ) {
        throw new AccesoError("no_encontrado");
      }
      const lista = await listarTrabajos(tx, actor.alcance, filtros);
      for (const t of lista) {
        if (t.estado === "en_cola") t.posicion = await posicion(tx, t.id);
      }
      return lista;
    });
  }

  /** Conteo por tipo y estado de todos los trabajos visibles (D-1 de T18a: el listado se limita a 100). */
  resumen(sesion: SesionResuelta): Promise<ResumenTrabajos> {
    return this.db.withTenant(contextoSesion(sesion), async (tx) => {
      const actor = await actorDe(tx, sesion.usuarioId);
      if (actor === null) throw new AccesoError("estudio_requerido");
      return resumenTrabajos(tx, actor.alcance);
    });
  }

  /**
   * `en_cola → cancelado` con `cancelado_usuario` (D2: gana quien cambia la fila). Orden: no visible → 404; visible
   * sin permiso (D9) → 403; no `en_cola` o carrera perdida → 409. El evento sale después del commit.
   */
  async cancelar(
    sesion: SesionResuelta,
    trabajoId: string,
  ): Promise<TrabajoVista> {
    if (!esUuid(trabajoId)) throw new AccesoError("no_encontrado");
    const ctx = contextoSesion(sesion);
    const resultado = await this.db.withTenant(ctx, async (tx) => {
      const actor = await actorDe(tx, sesion.usuarioId);
      if (actor === null) throw new AccesoError("estudio_requerido");
      const fila = await leerTrabajo(tx, trabajoId);
      if (
        fila === null ||
        !(await clienteVisible(tx, fila.clienteId, actor.alcance))
      ) {
        throw new AccesoError("no_encontrado");
      }
      if (!puedeCancelar(actor, fila)) {
        throw new AccesoError("permiso_denegado");
      }
      const gano =
        fila.estado === "en_cola" &&
        (await transicionar(tx, trabajoId, "en_cola", "cancelado", {
          motivo: "cancelado_usuario",
        }));
      if (!gano) throw new TrabajosError("trabajo_iniciado");
      const cancelada = await leerTrabajo(tx, trabajoId);
      const avisar = await destinatariosPendientes(this.notificador, tx);
      return { vista: vistaDe(cancelada as TrabajoFila), fila, avisar };
    });
    await this.notificador?.avisar(ctx.tenantId, resultado.avisar);
    await this.borrarImportacion(resultado.fila);
    const vista = resultado.vista;
    const redis = this.redis.publicador();
    if (redis !== null) {
      await publicarEvento(redis, ctx.tenantId, vista, {
        prefijo: this.redis.prefijo,
      });
    }
    return vista;
  }

  /**
   * Spec 044 (CA-8, en lugar de la caducidad de 24 h): tras el commit, un `sire.propuesta.importar` cancelado borra su archivo temporal
   * (solo una ruta de `importaciones/` del mismo estudio y cliente). Un fallo del storage no cambia la cancelación.
   */
  private async borrarImportacion(fila: TrabajoFila): Promise<void> {
    if (this.storage === undefined || fila.tipo !== "sire.propuesta.importar") return;
    const objeto = (fila.parametros as { objeto?: unknown } | null)?.objeto;
    const ruta = importacionDelCliente(objeto, fila.tenantId, fila.clienteId);
    if (ruta !== null) await this.storage.eliminar(ruta).catch(() => undefined);
  }
}
