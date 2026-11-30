/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y cuerpos JSON dinámicos en pruebas */
// Soporte de las pruebas HTTP de la spec 037 (T5, rojo): eliminar un cliente archivado. Encima de `soporte-credenciales.ts` (007b: banco con Redis
// y cola). Solo usa el contrato público de `plan.md#contratos` (API): HTTP y las tablas. No es una prueba ni código de producción.
//
// CONTRATO HTTP QUE ASUMEN LAS PRUEBAS (plan 037, «API»; T11 lo implementa; el frontend de T6 mockea las mismas formas):
//  - POST   /clientes/:clienteId/eliminacion  {ruc}  -> 200 `{solicitadaEn, purgaEn}` (ISO; purgaEn = solicitadaEn + 7 días; idempotente: repetir
//    devuelve las mismas fechas) · 400 `solicitud_invalida` (cuerpo que no es `{ruc: 11 dígitos}` estricto) · 403 (no es Dueño) · 404 `no_encontrado`
//    (ajeno, de otro estudio, inexistente o id mal formado) · 409 `cliente_no_archivado` · 422 `ruc_no_coincide`. `Cache-Control: no-store`.
//  - DELETE /clientes/:clienteId/eliminacion  -> 200 `ClienteDto` (archivado, sin `eliminacion`) · 403 · 404 · 409 `eliminacion_vencida` |
//    `eliminacion_inexistente`. `Cache-Control: no-store`.
//  - Estado: NO hay GET propio. `GET /clientes/:id` y `GET /clientes` (con `archivados=1`) traen `ClienteDto.eliminacion?: {solicitadaEn, purgaEn}`
//    solo mientras hay una eliminación pendiente (la clave AUSENTE, nunca `null`, si no la hay).
//  - Interceptor: en rutas con `:clienteId`, un 409 `cliente_archivado` (o el P0001 `cliente_en_eliminacion` del trigger de reactivar) de un cliente con
//    eliminación pendiente sale como 409 `{codigo: "cliente_en_eliminacion"}`. La asignación masiva (`/asignaciones/por-*`) sigue en `cliente_archivado`.
// Tabla (0095, plan «BD»): `cliente_eliminacion(tenant_id, id, cliente_id, solicitada_en, solicitada_por, purga_en, cancelada_en, cancelada_por,
// purgada_en, archivos_purgados_en)`. Mientras no exista (T8/T9), las consultas por SQL de este soporte devuelven `[]` en vez de fallar: el rojo
// dice «ruta ausente» (404 de la ruta), no «falta una migración».
import { randomUUID } from "node:crypto";
import {
  abrirBancoCola,
  canario,
  rucValido,
  type Actor,
  type BancoCola,
  type Estudio,
} from "./soporte-credenciales.js";
import * as roles from "./soporte-roles.js";
import type { Resp } from "./soporte.js";

export { canario, rucValido, roles };
export type { Actor, BancoCola, Estudio };

export const NO_ENCONTRADO = { codigo: "no_encontrado" };
export const EN_ELIMINACION = { codigo: "cliente_en_eliminacion" };
export const ARCHIVADO = { codigo: "cliente_archivado" };
export const ES_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** Lo que nunca debe aparecer en una respuesta de estas rutas (el sobre de la credencial y sus campos). */
export const SOBRE = /ciphertext|nonce|dek|tag|secret|clave/i;
export const PERIODO = "202610";
export const SIETE_DIAS_MS = 7 * 24 * 3600 * 1000;
export const ACCIONES_037 = ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada"] as const;

export interface EliminacionDto {
  solicitadaEn: string;
  purgaEn: string;
}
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

/** Cliente con valores reconocibles para buscar filtraciones (RUC, razón social y claves SOL). */
export interface ClienteSembrado {
  id: string;
  ruc: string;
  razonSocial: string;
  usuarioSol: string;
  claveSol: string;
}

export interface BancoEliminacion {
  b: BancoCola;
  sql: BancoCola["sql"];
  llamar(a: { cookie: string; csrf: string; tenantId: string }, m: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", ruta: string, cuerpo?: unknown): Promise<Resp>;
  estudio(): Promise<Estudio>;
  estudioCon(maxRucs: number): Promise<Estudio>;
  /** Cliente ARCHIVADO sembrado por SQL (con razón social y RUC únicos y reconocibles). */
  archivado(tenantId: string, o?: { razonSocial?: string; ruc?: string; responsable?: string; colaboradores?: string[] }): Promise<{ id: string; ruc: string; razonSocial: string }>;
  /** Cliente con credencial SOL guardada por HTTP (claves canario) y luego archivado por HTTP. */
  conSecretos(E: Estudio): Promise<ClienteSembrado>;
  /** Cliente activo. */
  activo(tenantId: string, o?: { razonSocial?: string; ruc?: string }): Promise<{ id: string; ruc: string; razonSocial: string }>;
  solicitar(a: Actor, clienteId: string, ruc: string): Promise<Resp>;
  cancelar(a: Actor, clienteId: string): Promise<Resp>;
  detalle(a: Actor, clienteId: string): Promise<Resp>;
  /** Solicita con el RUC del cliente y exige 200: precondición de las pruebas que parten de una eliminación pendiente. */
  solicitarOk(a: Actor, c: { id: string; ruc: string }): Promise<EliminacionDto>;
  /** Filas de `cliente_eliminacion` del cliente (por SQL; `[]` si la tabla aún no existe). */
  filas(clienteId: string): Promise<FilaEliminacion[]>;
  /** Mueve la solicitud pendiente 8 días al pasado (como superusuario): la gracia de 7 días ya venció. */
  vencer(clienteId: string): Promise<void>;
  auditoria(tenantId: string, accion: string, clienteId: string): Promise<any[]>;
  campanas(tenantId: string, clienteId: string): Promise<any[]>;
  /** Un Dueño más del estudio; con `desactivado`, su membresía queda desactivada. */
  dueno(E: Estudio, o?: { desactivado?: boolean }): Promise<Actor>;
  cerrar(): Promise<void>;
}

const seguro = async <T>(f: () => Promise<T[]>): Promise<T[]> => {
  try {
    return await f();
  } catch (e: any) {
    if (e?.code === "42P01" || e?.code === "42703" || e?.code === "42883") return [];
    throw e;
  }
};

export async function abrirBancoEliminacion(): Promise<BancoEliminacion> {
  const b = await abrirBancoCola();
  const sql = b.sql;
  const c = b.c;
  const llamar: BancoEliminacion["llamar"] = (a, m, ruta, cuerpo) => c.p.b.llamar(a as Actor, m, ruta, cuerpo);
  const sufijo = (): string => randomUUID().slice(0, 8).toUpperCase();

  const archivado: BancoEliminacion["archivado"] = async (tenantId, o = {}) => {
    const razonSocial = o.razonSocial ?? `CANARIO-RAZON-${sufijo()} SAC`;
    const s = await c.sembrar(tenantId, { razonSocial, ruc: o.ruc, responsable: o.responsable, colaboradores: o.colaboradores, archivado: true });
    return { ...s, razonSocial };
  };
  const activo: BancoEliminacion["activo"] = async (tenantId, o = {}) => {
    const razonSocial = o.razonSocial ?? `CANARIO-ACTIVO-${sufijo()} SAC`;
    const s = await c.sembrar(tenantId, { razonSocial, ruc: o.ruc });
    return { ...s, razonSocial };
  };

  const solicitar: BancoEliminacion["solicitar"] = (a, id, ruc) => llamar(a, "POST", `/clientes/${id}/eliminacion`, { ruc });
  const cancelar: BancoEliminacion["cancelar"] = (a, id) => llamar(a, "DELETE", `/clientes/${id}/eliminacion`);
  const detalle: BancoEliminacion["detalle"] = (a, id) => llamar(a, "GET", `/clientes/${id}`);

  return {
    b,
    sql,
    llamar,
    estudio: () => b.estudio(),
    estudioCon: (n) => b.estudioCon(n),
    archivado,
    activo,
    conSecretos: async (E) => {
      const cl = await activo(E.tenantId);
      const usuarioSol = canario("usuario-sol");
      const claveSol = canario("clave-sol");
      const g = await llamar(E.titular, "PUT", `/clientes/${cl.id}/credenciales/sol`, { usuario: usuarioSol, clave: claveSol });
      if (g.status !== 200) throw new Error(`la siembra de la credencial falló: HTTP ${g.status}`);
      const r = await llamar(E.titular, "POST", `/clientes/${cl.id}/archivar`);
      if (r.status !== 200) throw new Error(`la siembra del archivado falló: HTTP ${r.status}`);
      return { ...cl, usuarioSol, claveSol };
    },
    solicitar,
    cancelar,
    detalle,
    solicitarOk: async (a, cl) => {
      const r = await solicitar(a, cl.id, cl.ruc);
      if (r.status !== 200) throw new Error(`precondición: POST /clientes/${cl.id}/eliminacion dio HTTP ${r.status} ${r.text}`);
      return r.body as EliminacionDto;
    },
    filas: (id) =>
      seguro(() =>
        sql<FilaEliminacion>("select * from cliente_eliminacion where cliente_id = $1 order by solicitada_en, id", [id]),
      ),
    vencer: async (id) => {
      await seguro(() =>
        sql(
          `update cliente_eliminacion set solicitada_en = solicitada_en - interval '8 days', purga_en = purga_en - interval '8 days'
            where cliente_id = $1 and cancelada_en is null and purgada_en is null`,
          [id],
        ),
      );
    },
    auditoria: (tenantId, accion, clienteId) =>
      sql(
        `select accion, actor_tipo, usuario_id, entidad, entidad_id, cliente_id, datos from auditoria
          where tenant_id = $1 and accion = $2 and (cliente_id = $3 or entidad_id = $3) order by ocurrida_en, id`,
        [tenantId, accion, clienteId],
      ),
    campanas: (tenantId, clienteId) =>
      seguro(() =>
        sql(
          `select usuario_id, tipo, cliente_id, params from notificacion
            where tenant_id = $1 and tipo = 'cliente_eliminacion' and cliente_id = $2 order by creada_en, id`,
          [tenantId, clienteId],
        ),
      ),
    dueno: async (E, o = {}) => {
      const d = await c.p.b.miembro(E.tenantId, "dueno");
      if (o.desactivado === true) {
        await sql("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [E.tenantId, d.id]);
      }
      return d;
    },
    cerrar: () => b.cerrar(),
  };
}
