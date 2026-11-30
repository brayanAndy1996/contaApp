/* eslint-disable @typescript-eslint/no-explicit-any -- filas de pg sin tipar, como el resto del soporte de aislamiento */
// Soporte de las pruebas de BD de la spec 037 · T3 (rojo hasta 0095 parte 2, T9). No es una prueba (no termina en .spec.ts).
// Llama a las cinco funciones publicas de 0095 con los roles REALES de la app (`crearDb` de @contapp/db: login contapp_app +
// SET LOCAL ROLE + `app.*` LOCAL de withTenant) y siembra/mueve fechas con el superusuario (plan 037: «las pruebas mueven fechas como
// superusuario»). La siembra completa (todas las tablas clasificadas) es la de T2 (`EscenarioPurga.sembrar`).
//
// CONTRATO QUE FIJAN LAS PRUEBAS DE T3 (T9 lo implementa en 0095 y en packages/db/src/clientes/{eliminacion,purga}.ts). Lo que el plan
// deja abierto lo fija T3 [T3]:
//   cliente_eliminacion_solicitar(p_cliente uuid, p_ruc text) RETURNS TABLE (solicitada_en timestamptz, purga_en timestamptz) [T3]
//     · rol contapp_backend; estudio = app.tenant_id, actor = app.user_id (nunca por parametro).
//     · 42501 si app.user_id no es un Dueño ACTIVO del estudio de app.tenant_id (Administrador, contador, asistente, lectura, rol propio
//       con todos los permisos, Dueño desactivado, super-admin sin membresia, Dueño de otro estudio, sin app.user_id). Se comprueba ANTES
//       que el cliente: un no-Dueño no distingue clientes.
//     · P0002 si el cliente no existe o es de otro estudio, con el MISMO texto en ambos casos (404 uniforme) y sin ids ni RUC.
//     · P0001 MESSAGE 'cliente_no_archivado' si el cliente esta activo.
//     · 22023 si p_ruc no es exactamente el RUC del cliente (sin recortar espacios); el texto no lleva ni el RUC escrito ni el real.
//     · Repetida con una pendiente: devuelve LA MISMA fila (mismas fechas), no crea otra.
//     · purga_en = solicitada_en + 7 days exactos (en SQL); solicitada_por = app.user_id.
//     · Audita `cliente.eliminacion_solicitada` (actor usuario, cliente_id = el cliente, datos = {purgaEn}) y notifica a los Dueños
//       activos del estudio: notificacion tipo 'cliente_eliminacion', cliente_id = el cliente, params {fase: 'solicitada', purgaEn}.
//   cliente_eliminacion_cancelar(p_cliente uuid) RETURNS void · rol contapp_backend
//     · 42501 / P0002 como solicitar; P0001 'eliminacion_inexistente' sin pendiente; P0001 'eliminacion_vencida' con purga_en <= now().
//     · Marca cancelada_en/cancelada_por; el cliente sigue archivado e intacto. Audita `cliente.eliminacion_cancelada` (actor usuario) y
//       notifica params {fase: 'cancelada'}.
//   Trigger de reactivar (T8): UPDATE de archivado_at con una pendiente -> P0001 MESSAGE 'cliente_en_eliminacion'.
//   cliente_eliminacion_purgar(p_cliente uuid) RETURNS jsonb {estado, conteos} · rol contapp_worker; estudio = app.tenant_id
//     · estado: 'purgada' (borro todo lo de purga) | 'esperando' (un trabajo del cliente en 'ejecutando': sin cambios) | 'ya_purgada'
//       (la pendiente ya tiene purgada_en: sin cambios) | 'cancelada' (solo hay canceladas) | 'no_vencida' (purga_en > now()).
//     · conteos: {<tabla de purga>: filas borradas} (numeros); sin RUC, razon social ni secretos.
//     · P0002 si el cliente no tiene ninguna solicitud en el estudio, es de otro estudio o no existe (sin cambios).
//     · Bloqueo: cliente -> cliente_eliminacion -> job_registro del cliente (FOR UPDATE); anonimiza al final; `cliente.eliminado` con
//       actor usuario = solicitada_por; notifica {fase: 'completada'} a los Dueños SIN cliente_id ni RUC; marca purgada_en.
//     · Al volver (cualquier estado) deja app.tenant_id, app.user_id, app.cliente_purga y app.purga_modo como estaban.
//   cliente_eliminacion_archivos_purgados(p_cliente uuid) RETURNS void · rol contapp_worker: marca archivos_purgados_en una sola vez
//     (repetir no cambia la fecha); antes de purgar no marca nada.
//   auditoria_retencion_purgar() RETURNS jsonb {auditoria, descifrado} · rol contapp_worker; SOLO el estudio de app.tenant_id: borra
//     auditoria con ocurrida_en < now() - 5 years y auditoria_descifrado con created_at < now() - 5 years; nada mas.
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { PERMISOS_ASIGNABLES } from "../../packages/shared/src/acceso/efectivos.casos";
import { EscenarioPurga, TABLAS_PURGA, type ClienteSembrado, huellas, type Huella } from "./cliente-purga-soporte";
import { crearDb, type ContappDb, type ContextoTenant } from "./soporte";
import type { ClientePrueba } from "./trabajos-soporte";

export type { ClienteSembrado, ClientePrueba, ContappDb, ContextoTenant, Huella };
export { PERMISOS_ASIGNABLES, TABLAS_PURGA, huellas };

export const SQL = {
  solicitar: "select * from public.cliente_eliminacion_solicitar($1::uuid, $2::text)",
  cancelar: "select public.cliente_eliminacion_cancelar($1::uuid)",
  purgar: "select public.cliente_eliminacion_purgar($1::uuid) as r",
  archivos: "select public.cliente_eliminacion_archivos_purgados($1::uuid)",
  retencion: "select public.auditoria_retencion_purgar() as r",
  reactivar: "update public.cliente set archivado_at = null, updated_at = now() where id = $1::uuid",
} as const;

export const ESTADOS_PURGA = ["purgada", "esperando", "ya_purgada", "cancelada", "no_vencida"] as const;
export type EstadoPurga = (typeof ESTADOS_PURGA)[number];

export interface Gucs {
  rol: string;
  tenant: string;
  usuario: string;
  clientePurga: string;
  purgaModo: string;
}

export type Llamada =
  | { ok: true; rows: any[]; antes?: Gucs; despues?: Gucs }
  | { ok: false; code: string; message: string; detail: string; hint: string; where: string; antes?: Gucs; despues?: Gucs };

export const cod = (r: Llamada): string => (r.ok ? "ok" : r.code);
/** SQLSTATE y, si es P0001, su mensaje (`P0001 cliente_no_archivado`). */
export const motivo = (r: Llamada): string => (r.ok ? "ok" : r.code === "P0001" ? `P0001 ${r.message}` : r.code);
export const texto = (r: Llamada): string => (r.ok ? JSON.stringify(r.rows) : [r.message, r.detail, r.hint, r.where].join(" | "));
export function filas(r: Llamada): any[] {
  if (!r.ok) throw new Error(`la llamada fallo: ${r.code} ${r.message}`);
  return r.rows;
}
/** El jsonb de `purgar`/`retencion`. */
export const jsonDe = (r: Llamada): any => filas(r)[0]?.r;

function aLlamada(e: unknown): Llamada {
  const err = e as Record<string, unknown>;
  return {
    ok: false,
    code: String(err.code ?? "sin_codigo"),
    message: String(err.message ?? ""),
    detail: String(err.detail ?? ""),
    hint: String(err.hint ?? ""),
    where: String(err.where ?? ""),
  };
}

const SQL_GUCS = `select current_user::text as rol,
   coalesce(current_setting('app.tenant_id', true), '') as tenant,
   coalesce(current_setting('app.user_id', true), '') as usuario,
   coalesce(current_setting('app.cliente_purga', true), '') as cliente_purga,
   coalesce(current_setting('app.purga_modo', true), '') as purga_modo`;

class Revertir extends Error {}

/**
 * Una sentencia con el rol de `db` (withTenant real) dentro de un SAVEPOINT; confirma salvo `revertir`. Con `gucs`, lee current_user y
 * los `app.*` antes y despues de la sentencia en la misma transaccion. Nunca lanza por el error de la sentencia.
 */
export async function ejecutar(
  db: ContappDb,
  ctx: ContextoTenant,
  sql: string,
  values: unknown[] = [],
  o: { revertir?: boolean; gucs?: boolean } = {},
): Promise<Llamada> {
  let salida: Llamada | undefined;
  try {
    await db.withTenant(ctx, async (tx) => {
      const antes = o.gucs ? aGucs((await tx.query(SQL_GUCS)).rows[0]) : undefined;
      await tx.query("SAVEPOINT e037");
      try {
        const r = await tx.query(sql, values);
        await tx.query("RELEASE SAVEPOINT e037");
        salida = { ok: true, rows: r.rows };
      } catch (e) {
        await tx.query("ROLLBACK TO SAVEPOINT e037");
        salida = aLlamada(e);
      }
      if (o.gucs) {
        salida.antes = antes;
        salida.despues = aGucs((await tx.query(SQL_GUCS)).rows[0]);
      }
      if (o.revertir) throw new Revertir();
    });
  } catch (e) {
    if (!(e instanceof Revertir)) {
      // Un error de COMMIT (p. ej. serializacion) tambien es un desenlace de la llamada.
      if (salida === undefined || salida.ok) return aLlamada(e);
    }
  }
  return salida!;
}

const aGucs = (f: any): Gucs => ({
  rol: String(f.rol),
  tenant: String(f.tenant),
  usuario: String(f.usuario),
  clientePurga: String(f.cliente_purga),
  purgaModo: String(f.purga_modo),
});

export interface FilaEliminacion {
  id: string;
  tenant_id: string;
  cliente_id: string;
  solicitada_en: Date;
  solicitada_por: string;
  purga_en: Date;
  cancelada_en: Date | null;
  cancelada_por: string | null;
  purgada_en: Date | null;
  archivos_purgados_en: Date | null;
}

/** md5 de las filas de una consulta (superusuario), orden estable. */
export async function hashDe(admin: Pool, sql: string, values: unknown[] = []): Promise<Huella> {
  const r = await admin.query(
    `select count(*)::int as n, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '') as hash from (${sql}) x`,
    values,
  );
  return { n: Number(r.rows[0].n), hash: String(r.rows[0].hash) };
}

export class EscenarioEliminacion extends EscenarioPurga {
  private readonly dbs: ContappDb[] = [];

  /** Pool propio de un rol de la app (se cierra en `cerrarTodo`). */
  db(rol: "contapp_backend" | "contapp_worker", max = 4): ContappDb {
    const d = crearDb(rol, max);
    this.dbs.push(d);
    return d;
  }

  async cerrarTodo(): Promise<void> {
    await Promise.all(this.dbs.map((d) => d.close().catch(() => undefined)));
    await this.cerrar();
  }

  /** Dueño activo nuevo del estudio. */
  async dueno(tenantId: string): Promise<string> {
    return (await this.miembro(tenantId, "dueno")).id;
  }

  /** Miembro con un rol propio con TODOS los permisos asignables y alcance global. */
  async propioTotal(tenantId: string): Promise<string> {
    const rolId = randomUUID();
    await this.admin.query("insert into rol (tenant_id, id, nombre, alcance) values ($1, $2, $3, 'global')", [
      tenantId,
      rolId,
      `Rol total 037 ${rolId.slice(0, 8)}`,
    ]);
    for (const p of PERMISOS_ASIGNABLES) {
      await this.admin.query("insert into rol_permiso (tenant_id, rol_id, permiso) values ($1, $2, $3)", [tenantId, rolId, p]);
    }
    const u = await this.ea.cuenta();
    await this.admin.query(
      "insert into membresia (tenant_id, usuario_id, rol, rol_id) values ($1, $2, 'propio', $3)",
      [tenantId, u.id, rolId],
    );
    return u.id;
  }

  async archivar(clienteId: string): Promise<void> {
    await this.admin.query("update cliente set archivado_at = now() where id = $1 and archivado_at is null", [clienteId]);
  }

  /** Cliente sencillo (cliente + asignacion + trabajo completado + credencial centinela), archivado si se pide. */
  async clienteSimple(tenantId: string, o: { archivado?: boolean } = {}): Promise<ClientePrueba & { razonSocial: string }> {
    const c = await this.cliente(tenantId);
    const u = await this.usuarioDe(tenantId);
    await this.asignar(tenantId, c.id, u, "responsable");
    await this.job(tenantId, c, { estado: "completado" });
    await this.credencialCentinela(tenantId, c.id, `CENTS${c.id.slice(0, 8)}`);
    if (o.archivado ?? true) await this.archivar(c.id);
    const rs = String((await this.admin.query("select razon_social from cliente where id = $1", [c.id])).rows[0].razon_social);
    return { ...c, razonSocial: rs };
  }

  /** Cliente con una fila en cada tabla clasificada (T2), archivado. */
  async clienteCompleto(tenantId: string): Promise<ClienteSembrado> {
    const c = await this.sembrar(tenantId);
    await this.archivar(c.id);
    return c;
  }

  async eliminaciones(clienteId: string): Promise<FilaEliminacion[]> {
    return (
      await this.admin.query("select * from cliente_eliminacion where cliente_id = $1 order by solicitada_en, id", [clienteId])
    ).rows as FilaEliminacion[];
  }

  async pendiente(clienteId: string): Promise<FilaEliminacion | undefined> {
    return (await this.eliminaciones(clienteId)).find((x) => x.cancelada_en === null);
  }

  /** Mueve la pendiente al pasado: solicitada hace 8 dias, purga_en hace 1 dia (superusuario). */
  async vencer(clienteId: string): Promise<void> {
    const r = await this.admin.query(
      `update cliente_eliminacion set solicitada_en = now() - interval '8 days', purga_en = now() - interval '1 day'
        where cliente_id = $1 and cancelada_en is null and purgada_en is null`,
      [clienteId],
    );
    if (r.rowCount !== 1) throw new Error(`vencer: se esperaba 1 pendiente y hubo ${r.rowCount}`);
  }

  /** Huella de la fila de cliente (para ver que cancelar o un rechazo la dejan igual). */
  async huellaCliente(clienteId: string): Promise<Huella> {
    return hashDe(this.admin, "select * from cliente where id = $1", [clienteId]);
  }

  async auditoriaDe(clienteId: string): Promise<any[]> {
    return (
      await this.admin.query(
        "select * from auditoria where cliente_id = $1 or entidad_id = $1 order by ocurrida_en, id",
        [clienteId],
      )
    ).rows;
  }

  async notifsDe(tenantId: string, tipo = "cliente_eliminacion"): Promise<any[]> {
    return (
      await this.admin.query("select * from notificacion where tenant_id = $1 and tipo = $2 order by creada_en, id", [tenantId, tipo])
    ).rows;
  }

  /** Conteo de filas de un estudio en una tabla (superusuario). */
  async cuantasDelEstudio(tabla: "auditoria" | "auditoria_descifrado" | "notificacion" | "cliente_eliminacion", tenantId: string): Promise<number> {
    return Number((await this.admin.query(`select count(*)::int as n from public.${tabla} where tenant_id = $1`, [tenantId])).rows[0].n);
  }

  /** Estado de todo lo de un estudio en las tablas de purga + conservadas (para «no cambia nada»). */
  async huellaEstudio(tenantId: string): Promise<Record<string, Huella>> {
    const out: Record<string, Huella> = {};
    for (const t of [...TABLAS_PURGA, "auditoria", "auditoria_descifrado", "cliente_eliminacion"]) {
      out[t] = await hashDe(this.admin, `select * from public.${t} where tenant_id = $1`, [tenantId]);
    }
    return out;
  }
}

/** Ningun centinela de `c` en el texto. */
export function sinCentinelas(textoLibre: string, c: { ruc: string; razonSocial: string; centinela?: string }): string[] {
  return [c.ruc, c.razonSocial, ...(c.centinela ? [c.centinela] : [])].filter((s) => textoLibre.includes(s));
}
