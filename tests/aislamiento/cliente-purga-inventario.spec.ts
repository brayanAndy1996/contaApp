// Spec 037 · T2 (rojo hasta 0095) · D-6, CA-4: inventario de las tablas que nombran a un cliente, desde pg_constraint (FK directa o
// transitiva a `cliente`) e information_schema (columnas uuid `cliente_id` y afines). Toda tabla del inventario esta en CLASIFICACION
// (purga o conservada) y toda clasificada existe; una tabla nueva sin clasificar (con cliente_id, hija por FK sin cliente_id u oculta en
// otro esquema) rompe la prueba. La siembra de T2 (que usan T3 y CA-3) llena cada tabla clasificada para A, B (estudio E) y C (estudio F).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  CLASIFICACION,
  EscenarioPurga,
  ORDEN_PURGA,
  SOLO_INSERCION,
  TABLAS_PURGA,
  contarDe,
  huellas,
  inventario,
  sinClasificar,
  sobrantes,
  type ClienteSembrado,
} from "./cliente-purga-soporte";

let admin: Pool;
let ep: EscenarioPurga;
let A: ClienteSembrado;
let B: ClienteSembrado;
let C: ClienteSembrado;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ep = new EscenarioPurga(admin);
  const E = await ep.estudioPurga();
  const F = await ep.estudioPurga();
  A = await ep.sembrar(E);
  B = await ep.sembrar(E);
  C = await ep.sembrar(F);
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrar();
  await admin?.end();
});

describe("D-6 · inventario de tablas con cliente", () => {
  it("la prueba no es vacua: el inventario trae cliente, sus hijas directas y transitivas y las de cliente_id sin FK", async () => {
    const inv = await inventario(admin);
    for (const t of ["cliente", "compra", "compra_version", "compra_hallazgo", "regla_aceptacion", "venta_cruce_emitido", "auditoria", "notificacion"]) {
      expect(inv, t).toContain(t);
    }
  });

  it("toda tabla del inventario esta clasificada (purga o conservada)", async () => {
    expect(await sinClasificar(admin), "tablas con cliente sin clasificar en CLASIFICACION").toEqual([]);
  });

  it("toda tabla clasificada existe y nombra a un cliente (0095 crea cliente_eliminacion con cliente_id sin FK)", async () => {
    expect(await sobrantes(admin), "clasificadas que no estan en el inventario").toEqual([]);
  });

  it("cliente_eliminacion es conservada: su cliente_id no tiene FK (la fila sobrevive a la purga) y no guarda RUC", async () => {
    const fk = await admin.query(
      `select count(*)::int as n from pg_constraint where contype = 'f' and conrelid = to_regclass('public.cliente_eliminacion')
          and confrelid = 'public.cliente'::regclass`,
    );
    const cols = await admin.query(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'cliente_eliminacion'`,
    );
    const nombres = cols.rows.map((r) => String(r.column_name));
    expect(nombres, "la tabla existe").toContain("cliente_id");
    expect(fk.rows[0].n).toBe(0);
    expect(nombres.filter((n) => /ruc|razon/.test(n))).toEqual([]);
    expect(CLASIFICACION.cliente_eliminacion?.destino).toBe("conservada");
  });

  it("una tabla nueva sin clasificar lo rompe (en una transaccion revertida): con cliente_id, hija transitiva sin cliente_id y en otro esquema", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("create table public.zz037_huerfana (id uuid primary key, cliente_id uuid)");
      await c.query(
        `create table public.zz037_nieta (tenant_id uuid not null, compra_id uuid not null, version_n int not null,
           foreign key (tenant_id, compra_id, version_n) references public.compra_version (tenant_id, compra_id, n))`,
      );
      await c.query("create table interno.zz037_oculta (otro_cliente_id uuid)");
      expect(await sinClasificar(c)).toEqual(["interno.zz037_oculta", "zz037_huerfana", "zz037_nieta"]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
    expect((await inventario(admin)).filter((t) => t.includes("zz037"))).toEqual([]);
  });

  it("ORDEN_PURGA recorre exactamente las tablas de purga y SOLO_INSERCION son tablas de purga", () => {
    expect([...ORDEN_PURGA].sort()).toEqual(TABLAS_PURGA);
    for (const s of SOLO_INSERCION) expect(TABLAS_PURGA, s.tabla).toContain(s.tabla);
  });

  it("las de solo insercion de la purga son exactamente SOLO_INSERCION: ninguna tabla de purga nueva con trigger que rechace DELETE queda fuera", async () => {
    const r = await admin.query(
      `select distinct c.relname::text as tabla
         from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[]) and not t.tgisinternal
          and (t.tgtype & 2) <> 0 and (t.tgtype & 8) <> 0 and not p.prosecdef
        order by 1`,
      [TABLAS_PURGA],
    );
    expect(r.rows.map((x) => x.tabla)).toEqual(SOLO_INSERCION.map((s) => s.tabla).sort());
  });
});

describe("siembra de T2 (soporte de CA-3)", () => {
  it("A, B y C tienen al menos una fila en cada tabla de purga y en auditoria y auditoria_descifrado", async () => {
    for (const x of [A, B, C]) {
      const h = await huellas(admin, x.id, [...TABLAS_PURGA, "auditoria", "auditoria_descifrado"]);
      const vacias = Object.entries(h)
        .filter(([, v]) => v.n === 0)
        .map(([t]) => t);
      expect(vacias, `tablas vacias de ${x.id}`).toEqual([]);
    }
  });

  it("las filas de un cliente no se cuentan para otro (filtros por cliente sin solapes)", async () => {
    for (const t of TABLAS_PURGA) {
      const total = Number(
        (await admin.query(`select count(*)::int as n from public.${t} where tenant_id = $1`, [A.tenantId])).rows[0].n,
      );
      const nA = await contarDe(admin, t, A.id);
      const nB = await contarDe(admin, t, B.id);
      expect(nA + nB, t).toBeLessThanOrEqual(total);
    }
    expect(A.tenantId).toBe(B.tenantId);
    expect(C.tenantId).not.toBe(A.tenantId);
  });
});
