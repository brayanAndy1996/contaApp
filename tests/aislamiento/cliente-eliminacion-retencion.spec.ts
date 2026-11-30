// Spec 037 · T3 (rojo hasta T9) · D-8, CA-11 (017 D-7, RNF-021): `auditoria_retencion_purgar()` con contapp_worker por withTenant
// borra SOLO las filas de auditoria (ocurrida_en) y auditoria_descifrado (created_at) de mas de 5 años del estudio de app.tenant_id;
// nada mas joven (ni el borde de 5 años menos un dia), nada de otro estudio, ningun UPDATE; idempotente; `app.*` restaurados.
// Contrato en `cliente-eliminacion-soporte.ts`.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  cod,
  ejecutar,
  hashDe,
  jsonDe,
  texto,
  type ContappDb,
  type Llamada,
} from "./cliente-eliminacion-soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let worker: ContappDb;
let backend: ContappDb;
let X: string;
let Y: string;

/** Edades (intervalo SQL) sembradas en cada estudio, y si deben borrarse. */
const EDADES = [
  { edad: "6 years", vieja: true },
  { edad: "5 years 1 day", vieja: true },
  { edad: "5 years -1 day", vieja: false },
  { edad: "1 day", vieja: false },
  { edad: "0 seconds", vieja: false },
] as const;
const VIEJAS = EDADES.filter((e) => e.vieja).length;

interface Sembradas {
  auditoria: { id: string; vieja: boolean }[];
  descifrado: { id: string; vieja: boolean }[];
}
const sembradas: Record<string, Sembradas> = {};

async function sembrarEdades(tenantId: string): Promise<Sembradas> {
  const c = await ep.clienteSimple(tenantId);
  const cred = (await admin.query("select id from credencial where cliente_id = $1", [c.id])).rows[0].id as string;
  const s: Sembradas = { auditoria: [], descifrado: [] };
  for (const e of EDADES) {
    const a = await admin.query(
      `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, accion, cliente_id, entidad, entidad_id, datos)
       values ($1, date_trunc('milliseconds', now() - $2::interval), 'sistema', 'cliente.editado', $3, 'cliente', $3, '{"edad": true}'::jsonb) returning id`,
      [tenantId, e.edad, c.id],
    );
    s.auditoria.push({ id: a.rows[0].id, vieja: e.vieja });
    const sinCliente = await admin.query(
      `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, accion, entidad, entidad_id, datos)
       values ($1, date_trunc('milliseconds', now() - $2::interval), 'sistema', 'cliente.archivado', 'cliente', $3, '{}'::jsonb) returning id`,
      [tenantId, e.edad, randomUUID()],
    );
    s.auditoria.push({ id: sinCliente.rows[0].id, vieja: e.vieja });
    const d = await admin.query(
      `insert into auditoria_descifrado (tenant_id, credencial_id, cliente_id, tipo, motivo, resultado, created_at)
       values ($1, $2, $3, 'sol', 'prueba.037', 'ok', now() - $4::interval) returning id`,
      [tenantId, cred, c.id, e.edad],
    );
    s.descifrado.push({ id: d.rows[0].id, vieja: e.vieja });
  }
  return s;
}

beforeAll(async () => {
  admin = abrirAdmin(4);
  ep = new EscenarioEliminacion(admin);
  worker = ep.db("contapp_worker", 2);
  backend = ep.db("contapp_backend", 2);
  X = await ep.estudioPurga();
  Y = await ep.estudioPurga();
  await ep.dueno(X);
  await ep.dueno(Y);
  sembradas[X] = await sembrarEdades(X);
  sembradas[Y] = await sembrarEdades(Y);
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

const existen = async (tabla: "auditoria" | "auditoria_descifrado", ids: string[]): Promise<string[]> =>
  (await admin.query(`select id from public.${tabla} where id = any($1::uuid[]) order by id`, [ids])).rows.map((x) => x.id as string);
const ids = (xs: { id: string; vieja: boolean }[], vieja: boolean): string[] =>
  xs
    .filter((x) => x.vieja === vieja)
    .map((x) => x.id)
    .sort();
const jovenes = (tenantId: string, tabla: "auditoria" | "auditoria_descifrado") =>
  hashDe(
    admin,
    `select * from public.${tabla} where tenant_id = $1 and ${tabla === "auditoria" ? "ocurrida_en" : "created_at"} >= now() - interval '5 years' + interval '1 hour'`,
    [tenantId],
  );

/** Huellas del estudio sin las dos tablas que la retencion si toca. */
const sinAuditoria = (h: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(h).filter(([t]) => t !== "auditoria" && t !== "auditoria_descifrado"));

describe("CA-11 · retencion de auditoria > 5 años", () => {
  let r: Llamada;
  let antesJovenesX: { a: unknown; d: unknown };
  let antesY: { a: unknown; d: unknown; resto: unknown };
  let restoX: unknown;

  beforeAll(async () => {
    antesJovenesX = { a: await jovenes(X, "auditoria"), d: await jovenes(X, "auditoria_descifrado") };
    antesY = {
      a: await hashDe(admin, "select * from auditoria where tenant_id = $1", [Y]),
      d: await hashDe(admin, "select * from auditoria_descifrado where tenant_id = $1", [Y]),
      resto: await ep.huellaEstudio(Y),
    };
    restoX = sinAuditoria(await ep.huellaEstudio(X));
    r = await ejecutar(worker, { tenantId: X }, SQL.retencion, [], { gucs: true });
  });

  it("devuelve {auditoria, descifrado} con lo borrado del estudio", () => {
    expect(cod(r), texto(r)).toBe("ok");
    expect(jsonDe(r)).toEqual({ auditoria: 2 * VIEJAS, descifrado: VIEJAS });
  });

  it("borra las de mas de 5 años (6 años y 5 años + 1 dia) de ambas tablas", async () => {
    expect(await existen("auditoria", ids(sembradas[X]!.auditoria, true))).toEqual([]);
    expect(await existen("auditoria_descifrado", ids(sembradas[X]!.descifrado, true))).toEqual([]);
  });

  it("no toca nada mas joven (5 años - 1 dia, ayer, ahora): mismas filas y mismo contenido (sin UPDATE)", async () => {
    expect(await existen("auditoria", ids(sembradas[X]!.auditoria, false))).toEqual(ids(sembradas[X]!.auditoria, false));
    expect(await existen("auditoria_descifrado", ids(sembradas[X]!.descifrado, false))).toEqual(ids(sembradas[X]!.descifrado, false));
    expect({ a: await jovenes(X, "auditoria"), d: await jovenes(X, "auditoria_descifrado") }).toEqual(antesJovenesX);
  });

  it("solo el estudio de app.tenant_id: Y (otro estudio) queda igual, tambien sus filas viejas", async () => {
    expect({
      a: await hashDe(admin, "select * from auditoria where tenant_id = $1", [Y]),
      d: await hashDe(admin, "select * from auditoria_descifrado where tenant_id = $1", [Y]),
      resto: await ep.huellaEstudio(Y),
    }).toEqual(antesY);
    expect(await existen("auditoria", ids(sembradas[Y]!.auditoria, true))).toEqual(ids(sembradas[Y]!.auditoria, true));
  });

  it("no toca otras tablas del estudio", async () => {
    expect(sinAuditoria(await ep.huellaEstudio(X))).toEqual(restoX);
  });

  it("app.* quedan como estaban (purga_modo y cliente_purga vacios, mismo estudio y rol)", () => {
    expect(r.despues).toEqual(r.antes);
    expect(r.despues).toMatchObject({ rol: "contapp_worker", tenant: X, clientePurga: "", purgaModo: "" });
  });

  it("idempotente: la segunda vez borra 0 y no cambia nada", async () => {
    const antes = await ep.huellaEstudio(X);
    const r2 = await ejecutar(worker, { tenantId: X }, SQL.retencion);
    expect(jsonDe(r2)).toEqual({ auditoria: 0, descifrado: 0 });
    expect(await ep.huellaEstudio(X)).toEqual(antes);
  });

  it("en Y borra las de Y", async () => {
    const r3 = await ejecutar(worker, { tenantId: Y }, SQL.retencion);
    expect(jsonDe(r3)).toEqual({ auditoria: 2 * VIEJAS, descifrado: VIEJAS });
    expect(await existen("auditoria", ids(sembradas[Y]!.auditoria, true))).toEqual([]);
  });

  it("contapp_backend no puede ejecutarla (42501)", async () => {
    expect(cod(await ejecutar(backend, { tenantId: X }, SQL.retencion))).toBe("42501");
  });
});
