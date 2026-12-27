// Spec 059b · C9, ronda adversarial (adversario). SQL directo contra `venta_version` con cada rol, fingiendo una purga (`app.cliente_purga`,
// `app.purga_modo`) y con contextos vacíos, basura o de otro estudio: nadie reescribe ni borra el historial de una venta del SIRE. Datos
// inventados. Cada caso se revierte.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EscenarioArchivos } from "./archivos-soporte";
import { abrirAdmin } from "./auth-soporte";
import { enRol, MIGRATOR, PURGADOR, ROLES_APP } from "./cliente-purga-soporte";
import type { ClientePrueba } from "./trabajos-soporte";
import { PERIODO } from "./ventas-soporte";

let admin: Pool;
let ec: EscenarioArchivos;
let X: string;
let Y: string;
let ux: string;
let c: ClientePrueba;
let ventaId: string;

const INSERTAR = `insert into public.venta_version (tenant_id, cliente_id, periodo, venta_id, n, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, accion, usuario_id)
  values ($1, $2, $3, $4, $5, 0, 0, 0, 0, 0, 0, 0, 0, 'cero', $6)`;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioArchivos(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  c = await ec.cliente(X);
  ventaId = await ec.venta(X, c, { tipo: "01", serie: "F001", numero: "12", montos: { baseGravada: "500.00", igv: "90.00", total: "590.00" } });
  await admin.query(INSERTAR, [X, c.id, PERIODO, ventaId, 2, ux]);
});
afterAll(async () => {
  await ec?.limpiar();
  await admin?.end();
});

const cuantas = async () => (await admin.query("select count(*)::int as n from venta_version where venta_id = $1", [ventaId])).rows[0].n as number;

describe("ADV-059b-10 · SQL directo sobre el historial de una venta del SIRE", () => {
  it.each([...ROLES_APP, MIGRATOR])("%s fingiendo una purga: no borra, no actualiza, no reemplaza con ON CONFLICT ni trunca", async (rol) => {
    await enRol(admin, rol, { tenantId: X, clientePurga: c.id, purgaModo: "cliente" }, async (s) => {
      for (const [sql, valores] of [
        ["delete from public.venta_version where venta_id = $1", [ventaId]],
        ["update public.venta_version set total = 0, accion = 'original' where venta_id = $1", [ventaId]],
        [`${INSERTAR} on conflict (tenant_id, venta_id, n) do update set usuario_id = excluded.usuario_id`, [X, c.id, PERIODO, ventaId, 2, ux]],
        ["truncate public.venta_version", []],
        ["alter table public.venta_version disable trigger user", []],
      ] as [string, unknown[]][]) {
        const r = await s.q(sql, valores);
        if (rol === MIGRATOR && sql.startsWith("alter")) continue; // el dueño de la tabla: solo migra, la app no entra con él
        expect(r.ok && r.filas !== 0, `${rol}: ${sql.slice(0, 40)}`).toBe(false);
        if (!r.ok) expect(["42501", "23514", "23505"], r.message).toContain(r.code);
      }
    });
    expect(await cuantas()).toBe(1);
  });

  it("el purgador con el cliente o el estudio de otro, sin contexto o con basura: no borra nada", async () => {
    const otro = await ec.cliente(X);
    for (const ctx of [
      { tenantId: X, clientePurga: otro.id },
      { tenantId: Y, clientePurga: c.id },
      { tenantId: X, clientePurga: "" },
      { tenantId: X, clientePurga: "%" },
      { tenantId: "", clientePurga: c.id },
    ]) {
      await enRol(admin, PURGADOR, ctx, async (s) => {
        const r = await s.q("delete from public.venta_version where venta_id = $1", [ventaId]);
        expect(r.ok && r.filas !== 0, JSON.stringify(ctx)).toBe(false);
      });
    }
    expect(await cuantas()).toBe(1);
  });
});
