// Spec 037 · T2 (rojo hasta 0095), T16 (H-2 de la ronda 1) · D-6, CA-4: inventario de las tablas que nombran a un cliente, desde
// pg_constraint (FK directa o transitiva a `cliente`) y pg_attribute (columnas uuid o uuid[] con `cliente` en el nombre, cualquier
// uuid[] y columnas de RUC). Toda tabla del inventario esta en CLASIFICACION (purga, conservada o fuera de alcance justificada; lista
// cerrada) y toda clasificada existe; una tabla nueva sin clasificar (con cliente_id, con `clientes uuid[]`, hija por FK sin
// cliente_id, con un RUC o oculta en otro esquema) rompe la prueba. `gnd_ciiu` (cache de CIIU por RUC, H-1) es purga por clave RUC.
// T18 (H-7 de la ronda 2): tambien el id como texto, el RUC bigint/numeric o en mayusculas, columnas json(b) de clientes y las vistas
// (materializadas o no) que derivan de una relacion del inventario.
// La siembra de T2 (que usan T3 y CA-3) llena cada tabla de purga para A, B (estudio E) y C (estudio F).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  CLASIFICACION,
  EscenarioPurga,
  ORDEN_PURGA,
  SOLO_INSERCION,
  TABLAS_CONSERVADAS,
  TABLAS_FUERA,
  TABLAS_PURGA,
  contarDe,
  huellas,
  inventario,
  inventarioDetalle,
  sinClasificar,
  sinClasificarDetalle,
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
    for (const t of ["cliente", "compra", "compra_version", "compra_hallazgo", "regla_aceptacion", "venta_cruce_emitido", "auditoria", "notificacion", "gnd_ciiu", "tenant"]) {
      expect(inv, t).toContain(t);
    }
  });

  it("toda tabla del inventario esta clasificada (purga, conservada o fuera de alcance justificada)", async () => {
    expect(await sinClasificarDetalle(admin), "tablas que nombran a un cliente sin clasificar en CLASIFICACION").toEqual([]);
  });

  it("lista cerrada: el inventario es EXACTAMENTE lo clasificado, y cada clasificada tiene un tratamiento valido", async () => {
    expect(await inventario(admin)).toEqual(Object.keys(CLASIFICACION).sort());
    expect([...TABLAS_PURGA, ...TABLAS_CONSERVADAS, ...TABLAS_FUERA].sort()).toEqual(Object.keys(CLASIFICACION).sort());
    const malas = Object.entries(CLASIFICACION)
      .filter(([, c]) => !["purga", "conservada", "fuera"].includes(c.destino))
      .map(([t]) => t);
    expect(malas, "tablas con un tratamiento que no es purga | conservada | fuera").toEqual([]);
  });

  it("fuera de alcance: exactamente tenant, auth.registro_pendiente y el catalogo global; cada una justificada y vista SOLO por su RUC", async () => {
    expect(TABLAS_FUERA).toEqual(["auth.registro_pendiente", "proveedor_global", "proveedor_global_historial", "tenant"]);
    const det = Object.fromEntries((await inventarioDetalle(admin)).map((d) => [d.tabla, d.motivos]));
    for (const t of TABLAS_FUERA) {
      const c = CLASIFICACION[t]!;
      expect(c.destino === "fuera" ? c.justificacion.trim().length : 0, `${t}: sin justificacion`).toBeGreaterThan(20);
      expect(c.filtro, `${t}: una tabla fuera de alcance no elige filas`).toBe("false");
      // Con FK a cliente, una columna que nombra a un cliente o una lista uuid[] no puede quedar fuera: solo por una columna de RUC.
      expect(det[t], `${t}: no la ve el inventario`).toBeDefined();
      expect(det[t]!.filter((m) => !m.startsWith("ruc:")), `${t}: la ve el inventario por algo mas que un RUC`).toEqual([]);
    }
  });

  it("H-1: gnd_ciiu (cache de CIIU por RUC) la ve el inventario por su RUC y es purga por clave RUC dentro del estudio del cliente", async () => {
    const det = (await inventarioDetalle(admin)).find((d) => d.tabla === "gnd_ciiu");
    expect(det?.motivos, "gnd_ciiu en el inventario").toEqual(["ruc:ruc"]);
    expect(CLASIFICACION.gnd_ciiu?.destino).toBe("purga");
    expect(TABLAS_PURGA).toContain("gnd_ciiu");
    // El filtro elige la fila del RUC de A en E, no la del mismo RUC en F (otro estudio) ni la de B (mismo estudio).
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query(`insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711') on conflict do nothing`, [C.tenantId, A.ruc]);
      const filas = await c.query(`select tenant_id, ruc from gnd_ciiu where ${CLASIFICACION.gnd_ciiu!.filtro}`, [A.id]);
      expect(filas.rows).toEqual([{ tenant_id: A.tenantId, ruc: A.ruc }]);
      expect(await contarDe(c, "gnd_ciiu", B.id)).toBe(1);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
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

  it("una tabla nueva sin clasificar lo rompe (en una transaccion revertida): cliente_id, uuid[], FK con otro nombre, hija transitiva, RUC y otro esquema", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("create table public.zz037_huerfana (id uuid primary key, cliente_id uuid)");
      await c.query(
        `create table public.zz037_nieta (tenant_id uuid not null, compra_id uuid not null, version_n int not null,
           foreign key (tenant_id, compra_id, version_n) references public.compra_version (tenant_id, compra_id, n))`,
      );
      await c.query("create table interno.zz037_oculta (otro_cliente_id uuid)");
      // H-2 (R1-2): listas de clientes sin FK posible, con y sin `cliente` en el nombre.
      await c.query("create table public.zz037_lista (tenant_id uuid not null, clientes uuid[] not null)");
      await c.query("create table public.zz037_ids (tenant_id uuid not null, ids uuid[] not null)");
      // FK a cliente por una columna que no se llama cliente.
      await c.query(
        `create table public.zz037_titular (tenant_id uuid not null, titular uuid not null,
           foreign key (tenant_id, titular) references public.cliente (tenant_id, id))`,
      );
      // H-2 (R1-3): el cliente por su RUC (ruc, ruc_*, *_ruc; texto o char, tambien en arrays).
      await c.query("create table public.zz037_ruc (tenant_id uuid not null, ruc char(11) not null)");
      await c.query("create table public.zz037_ruc_pre (tenant_id uuid not null, ruc_contribuyente text not null)");
      await c.query("create table public.zz037_ruc_suf (tenant_id uuid not null, doc_ruc varchar(11) not null)");
      await c.query("create table public.zz037_rucs (tenant_id uuid not null, rucs text[] not null)");
      // No son RUC: un numero con `ruc` en el nombre ni una palabra que lo contiene.
      await c.query("create table public.zz037_ruido (tenant_id uuid not null, precio_ruc numeric(14,2), estructura text, ids_usuario uuid)");
      expect(await sinClasificar(c)).toEqual([
        "interno.zz037_oculta",
        "zz037_huerfana",
        "zz037_ids",
        "zz037_lista",
        "zz037_nieta",
        "zz037_ruc",
        "zz037_ruc_pre",
        "zz037_ruc_suf",
        "zz037_rucs",
        "zz037_titular",
      ]);
      // El mensaje del fallo nombra la tabla y la columna (o la FK) por la que la ve.
      expect(await sinClasificarDetalle(c)).toEqual([
        "interno.zz037_oculta (cliente:otro_cliente_id)",
        "zz037_huerfana (cliente:cliente_id)",
        "zz037_ids (uuid[]:ids)",
        "zz037_lista (cliente:clientes)",
        "zz037_nieta (fk)",
        "zz037_ruc (ruc:ruc)",
        "zz037_ruc_pre (ruc:ruc_contribuyente)",
        "zz037_ruc_suf (ruc:doc_ruc)",
        "zz037_rucs (ruc:rucs)",
        "zz037_titular (fk)",
      ]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
    expect((await inventario(admin)).filter((t) => t.includes("zz037"))).toEqual([]);
  });

  it("H-7: tambien lo rompen el id como texto, el RUC numerico o en mayusculas, el jsonb de clientes y las vistas (materializadas o no)", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      // El id del cliente guardado como texto (tambien en arrays) y listas/objetos de clientes en json(b).
      await c.query("create table public.zz037_cli_texto (tenant_id uuid not null, cliente_id text not null)");
      await c.query("create table public.zz037_cli_varchar (tenant_id uuid not null, clientes_ids varchar(36)[] not null)");
      await c.query(`create table public.zz037_cli_camel (tenant_id uuid not null, "ClienteId" char(36) not null)`);
      await c.query("create table public.zz037_clientes_jsonb (tenant_id uuid not null, clientes jsonb not null)");
      await c.query("create table public.zz037_cliente_json (tenant_id uuid not null, cliente json not null)");
      // El RUC como numero entero (bigint, numeric sin decimales o sin precision), en mayusculas, con otro separador o por dominio.
      await c.query("create table public.zz037_ruc_bigint (tenant_id uuid not null, ruc bigint not null)");
      await c.query("create table public.zz037_ruc_numeric (tenant_id uuid not null, ruc numeric(11, 0) not null)");
      await c.query("create table public.zz037_ruc_libre (tenant_id uuid not null, ruc_emisor numeric not null)");
      await c.query("create table public.zz037_rucs_bigint (tenant_id uuid not null, rucs bigint[] not null)");
      await c.query(`create table public.zz037_ruc_mayus (tenant_id uuid not null, "RUC" char(11) not null)`);
      await c.query(`create table public.zz037_ruc_guion (tenant_id uuid not null, "Ruc-Emisor" text not null)`);
      await c.query("create table public.zz037_rucs_jsonb (tenant_id uuid not null, rucs jsonb not null)");
      await c.query("create domain public.zz037_ruc_t as char(11)");
      await c.query("create table public.zz037_ruc_dominio (tenant_id uuid not null, doc_ruc public.zz037_ruc_t not null)");
      // Vistas: materializada (guarda copia) y normal, aunque no expongan columnas sospechosas; y una vista de la vista.
      await c.query("create materialized view public.zz037_mv as select tenant_id, razon_social from public.cliente");
      await c.query("create view public.zz037_v as select tenant_id, razon_social from public.cliente");
      await c.query("create view public.zz037_v2 as select razon_social from public.zz037_mv");
      await c.query("create materialized view public.zz037_mv_ruc as select tenant_id, ruc from public.gnd_ciiu");
      // Sanidad (ya las veia; no se rompen): particionada con FK compuesta a (tenant_id, id) y su particion.
      await c.query(
        `create table public.zz037_part (tenant_id uuid not null, cli uuid not null,
           foreign key (tenant_id, cli) references public.cliente (tenant_id, id)) partition by list (tenant_id)`,
      );
      await c.query(`create table public.zz037_part_a partition of public.zz037_part for values in ('${A.tenantId}')`);
      // No nombran a un cliente: montos y contadores con `ruc`, un booleano con `clientes`, enteros de 4 bytes y una vista sin cliente.
      await c.query(
        `create table public.zz037_ruido2 (tenant_id uuid not null, precio_ruc numeric(14, 2), max_rucs integer, "MAX_RUCS" smallint,
           todos_clientes boolean, cliente_n integer, ruc_ms integer)`,
      );
      await c.query("create view public.zz037_v_plan as select codigo from public.plan");
      await c.query("create materialized view public.zz037_mv_ruido as select precio_ruc, max_rucs from public.zz037_ruido2");
      expect(await sinClasificarDetalle(c)).toEqual([
        "zz037_cli_camel (cliente:ClienteId)",
        "zz037_cli_texto (cliente:cliente_id)",
        "zz037_cli_varchar (cliente:clientes_ids)",
        "zz037_cliente_json (cliente:cliente)",
        "zz037_clientes_jsonb (cliente:clientes)",
        "zz037_mv (deriva:cliente)",
        "zz037_mv_ruc (deriva:gnd_ciiu, ruc:ruc)",
        "zz037_part (fk)",
        "zz037_part_a (fk)",
        "zz037_ruc_bigint (ruc:ruc)",
        "zz037_ruc_dominio (ruc:doc_ruc)",
        "zz037_ruc_guion (ruc:Ruc-Emisor)",
        "zz037_ruc_libre (ruc:ruc_emisor)",
        "zz037_ruc_mayus (ruc:RUC)",
        "zz037_ruc_numeric (ruc:ruc)",
        "zz037_rucs_bigint (ruc:rucs)",
        "zz037_rucs_jsonb (ruc:rucs)",
        "zz037_v (deriva:cliente)",
        "zz037_v2 (deriva:cliente)",
      ]);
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
