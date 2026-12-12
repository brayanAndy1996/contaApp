// Spec 046 (T3, rojo): migración 0102, parte del número de documento (CA-11). `buzon_mensaje.numero_documento` con su CHECK, su índice,
// el relleno de las filas existentes desde el asunto (la misma regla que `extraerNumeroDocumento` de `packages/domain`) y el
// aislamiento por estudio. Falla hoy porque 0102 no existe.
//
// CONTRATO DE BD que fijan estas pruebas (lo implementa T6 en `packages/db/migrations/0102_buzon_sol_real.sql`):
//   buzon_mensaje.numero_documento   text NULL, CHECK char_length <= 40 (23514), sin cambiar las demás columnas ni los permisos:
//                                    el worker lo escribe al insertar (INSERT de tabla) pero no lo actualiza (sin UPDATE de columna);
//                                    el backend solo lo lee (SELECT de tabla). RLS FORCE y política tenant_isolation (de 0054) intactas.
//   índice en buzon_mensaje por (tenant_id, cliente_id, numero_documento, ...) (puede ser parcial: numero_documento IS NOT NULL).
//   interno.buzon_numero_documento(p_asunto text) RETURNS text   la regla de `extraerNumeroDocumento` en SQL, con la tabla común de
//                                    `packages/domain/src/buzon/numero-documento.casos.ts`; NULL → NULL. Sin efectos ni lecturas de tablas.
//   Relleno: la migración contiene UN `UPDATE buzon_mensaje SET numero_documento = interno.buzon_numero_documento(asunto) ...` autónomo
//   (sin parámetros) que solo toca filas con numero_documento NULL (idempotente: no pisa un número ya puesto). Esta prueba lo extrae del
//   archivo y lo ejecuta (en una transacción que se revierte) sobre filas sembradas.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CON_NUMERO,
  SIN_NUMERO,
} from "../../packages/domain/src/buzon/numero-documento.casos";
import {
  abrirAdmin,
  comoRol,
  EscenarioBuzon,
  insertarMensaje,
  probar,
  type ClientePrueba,
} from "./buzon-soporte";
import { columnasConPriv } from "./notificaciones-soporte";

const MIGRACION = fileURLToPath(
  new URL("../../packages/db/migrations/0102_buzon_sol_real.sql", import.meta.url),
);

let admin: Pool;
let eb: EscenarioBuzon;
let X: string;
let Y: string;
let cx: ClientePrueba;
let cy: ClientePrueba;

beforeAll(async () => {
  admin = abrirAdmin(6);
  eb = new EscenarioBuzon(admin);
  X = (await eb.estudio()).id;
  Y = (await eb.estudio()).id;
  cx = await eb.et.cliente(X);
  cy = await eb.et.cliente(Y);
});
afterAll(async () => {
  await eb?.limpiar();
  await admin?.end();
});

const rechazo = (r: { ok: boolean; code?: string }, code: string) => {
  expect(r.ok, "la sentencia debía fallar").toBe(false);
  if (!r.ok) expect((r as { code: string }).code).toBe(code);
};

const INSERT_WORKER = `insert into buzon_mensaje
    (cliente_id, id_sunat, asunto, remitente, fecha, categoria, critico, version_catalogo, avisado, leido_sunat,
     adjuntos_declarados, numero_documento)
  values ($1::uuid, $2::text, 'Asunto', 'SUNAT', now() - interval '2 days', 'otro', false, 1, false, false, 0, $3::text)
  returning id`;

describe("columna, CHECK e índice (0102)", () => {
  it("numero_documento es text y admite NULL", async () => {
    const r = await admin.query(
      `select data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'buzon_mensaje' and column_name = 'numero_documento'`,
    );
    expect(r.rows).toEqual([{ data_type: "text", is_nullable: "YES" }]);
  });

  it("acepta hasta 40 caracteres y rechaza 41 (23514); NULL es válido", async () => {
    const r = await comoRol(admin, "contapp_worker", X, async (c) => ({
      c40: await probar(c, INSERT_WORKER, [cx.id, "N-40", "1".repeat(40)]),
      c41: await probar(c, INSERT_WORKER, [cx.id, "N-41", "1".repeat(41)]),
      nulo: await probar(c, INSERT_WORKER, [cx.id, "N-NULL", null]),
    }));
    expect(r.c40.ok).toBe(true);
    rechazo(r.c41, "23514");
    expect(r.nulo.ok).toBe(true);
  });

  it("hay un índice por (tenant_id, cliente_id, numero_documento) para el filtro de la bandeja", async () => {
    const r = await admin.query(
      `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'buzon_mensaje'
          and indexdef ~ 'numero_documento'`,
    );
    const defs = r.rows.map((x) => String(x.indexdef));
    expect(defs.length, "falta un índice sobre numero_documento").toBeGreaterThan(0);
    expect(
      defs.some((d) => /\(tenant_id,\s*cliente_id,\s*numero_documento/.test(d)),
      defs.join(" | "),
    ).toBe(true);
  });
});

describe("permisos y RLS del número (0102)", () => {
  it("el worker puede insertar el número y el backend no inserta nada", async () => {
    const w = await comoRol(admin, "contapp_worker", X, (c) =>
      probar(c, INSERT_WORKER, [cx.id, "W-1", "0123-2026"]),
    );
    expect(w.ok, JSON.stringify(w)).toBe(true);
    const b = await comoRol(admin, "contapp_backend", X, (c) =>
      probar(c, INSERT_WORKER, [cx.id, "B-1", "0123-2026"]),
    );
    rechazo(b, "42501");
  });

  it("ningún rol de la app puede cambiar el número después (sin UPDATE de columna): 42501", async () => {
    const id = await insertarMensaje(admin, X, cx.id, { asunto: "N° 0123-2026" });
    await admin.query("update buzon_mensaje set numero_documento = '0123-2026' where id = $1", [id]);
    for (const rol of ["contapp_worker", "contapp_backend"]) {
      const r = await comoRol(admin, rol, X, (c) =>
        probar(c, "update buzon_mensaje set numero_documento = '999999' where id = $1", [id]),
      );
      rechazo(r, "42501");
    }
    expect(await columnasConPriv(admin, "contapp_worker", "buzon_mensaje", "UPDATE")).not.toContain("numero_documento");
    expect(await columnasConPriv(admin, "contapp_backend", "buzon_mensaje", "UPDATE")).not.toContain("numero_documento");
    expect(await columnasConPriv(admin, "contapp_backend", "buzon_mensaje", "SELECT")).toContain("numero_documento");
  });

  it("RLS: dos estudios con el mismo número; cada uno ve solo el suyo y por número no se llega al otro", async () => {
    const idX = await insertarMensaje(admin, X, cx.id, { asunto: "N° 777777" });
    const idY = await insertarMensaje(admin, Y, cy.id, { asunto: "N° 777777" });
    await admin.query("update buzon_mensaje set numero_documento = '777777' where id = any($1::uuid[])", [[idX, idY]]);
    const vistoPor = async (tenant: string) =>
      (
        await comoRol(admin, "contapp_backend", tenant, (c) =>
          c.query("select id from buzon_mensaje where numero_documento = '777777'"),
        )
      ).rows.map((f) => f.id);
    expect(await vistoPor(X)).toEqual([idX]);
    expect(await vistoPor(Y)).toEqual([idY]);
    // Sin estudio en la sesión no se ve ninguna fila.
    const sin = await comoRol(admin, "contapp_backend", null, async (c) => {
      await c.query("select set_config('app.tenant_id', '', true)");
      return c.query("select id from buzon_mensaje where numero_documento = '777777'");
    });
    expect(sin.rows).toEqual([]);
  });

  it("RLS FORCE y la política tenant_isolation de buzon_mensaje siguen vigentes", async () => {
    const c = await admin.query(
      "select relrowsecurity as rls, relforcerowsecurity as forzada from pg_class where oid = 'public.buzon_mensaje'::regclass",
    );
    expect(c.rows[0]).toEqual({ rls: true, forzada: true });
    const p = await admin.query(
      "select policyname from pg_policies where schemaname = 'public' and tablename = 'buzon_mensaje'",
    );
    expect(p.rows.map((x) => x.policyname)).toContain("tenant_isolation");
  });
});

describe("interno.buzon_numero_documento: la misma regla que el dominio (tabla común)", () => {
  const llamar = async (asunto: string | null): Promise<string | null> =>
    (await admin.query("select interno.buzon_numero_documento($1::text) as n", [asunto])).rows[0].n;

  it.each(CON_NUMERO)("%s", async (_n, asunto, esperado) => {
    expect(await llamar(asunto)).toBe(esperado);
  });

  it.each(SIN_NUMERO)("sin número: %s", async (_n, asunto) => {
    expect(await llamar(asunto)).toBeNull();
  });

  it("NULL → NULL y mayúsculas/minúsculas no cambian el resultado", async () => {
    expect(await llamar(null)).toBeNull();
    for (const [nombre, asunto, esperado] of CON_NUMERO) {
      expect(await llamar(asunto.toUpperCase()), nombre).toBe(esperado);
      expect(await llamar(asunto.toLowerCase()), nombre).toBe(esperado);
    }
  });

  it("es una función pura: IMMUTABLE y sin SECURITY DEFINER", async () => {
    const r = await admin.query(
      `select p.provolatile as volatilidad, p.prosecdef as secdef
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'interno' and p.proname = 'buzon_numero_documento'`,
    );
    expect(r.rows).toEqual([{ volatilidad: "i", secdef: false }]);
  });
});

describe("relleno de la migración 0102 (filas existentes)", () => {
  /** La sentencia UPDATE de relleno, tal como está en el archivo (sin comentarios de línea). */
  function sentenciaRelleno(): string {
    const sentencias = readFileSync(MIGRACION, "utf8")
      .split("--> statement-breakpoint")
      .map((s) =>
        s
          .split("\n")
          .filter((l) => !l.trim().startsWith("--"))
          .join("\n")
          .trim()
          .replace(/;$/, ""),
      );
    const candidatas = sentencias.filter(
      (s) => /^update\s+(public\.)?"?buzon_mensaje"?\b/i.test(s) && /numero_documento/i.test(s),
    );
    expect(candidatas, "la migración debe tener un UPDATE de buzon_mensaje que rellena numero_documento").toHaveLength(1);
    expect(candidatas[0]).toMatch(/interno\.buzon_numero_documento\s*\(/i);
    expect(candidatas[0]).toMatch(/numero_documento\s+is\s+null/i);
    return candidatas[0]!;
  }

  it("rellena desde el asunto las filas sin número, deja NULL donde no hay y no pisa un número ya puesto", async () => {
    const sentencia = sentenciaRelleno();
    const r = await comoRol(admin, null, null, async (c) => {
      const con = await insertarMensaje(c, X, cx.id, { asunto: "Resolución N° 0123-2026" });
      const sin = await insertarMensaje(c, X, cx.id, { asunto: "Aviso sin número" });
      const previo = await insertarMensaje(c, Y, cy.id, { asunto: "Resolución N° 555555" });
      await c.query("update buzon_mensaje set numero_documento = 'MANUAL-1' where id = $1", [previo]);
      await c.query(sentencia);
      const f = (id: string) =>
        c
          .query("select numero_documento as n from buzon_mensaje where id = $1", [id])
          .then((x) => x.rows[0].n);
      const primera = { con: await f(con), sin: await f(sin), previo: await f(previo) };
      await c.query(sentencia); // idempotente
      const segunda = { con: await f(con), sin: await f(sin), previo: await f(previo) };
      return { primera, segunda };
    });
    expect(r.primera).toEqual({ con: "0123-2026", sin: null, previo: "MANUAL-1" });
    expect(r.segunda).toEqual(r.primera);
  });
});
