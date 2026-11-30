import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContappDb } from "@contapp/db";
import {
  crearStorage,
  crearStoragePurga,
  rutaArchivo,
  rutaBuzon,
  rutaXml,
} from "@contapp/storage";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarFilas017 } from "../../../test/notificaciones.js";
import {
  cargarPurgarClientes,
  limpiarEliminaciones,
  sembrarEliminacion,
} from "../../../test/purga.js";
import { crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import type { EventoLog } from "../registro.js";

// Spec 037 · T22 (rojo hasta T23; integración con PostgreSQL real, rol contapp_worker, LocalStorage REAL en un directorio temporal):
// CA-13 / D-9, barrido de seguridad de 30 días del trabajo diario `cliente.purgar`. El contrato del barrido está en
// `purgar-clientes-barrido.spec.ts` (cabecera) y en `plan.md#contratos` (Barrido).
//   - A (estudio T) purgada hace 29 días, con el storage ya marcado: un objeto que reaparece bajo `{area}/{T}/{A}/` se borra en la corrida.
//   - D (estudio T) purgada hace 31 días: su prefijo NO se toca. B (T, activo) y C (otro estudio F, activo): intactos.
//   - `cliente_eliminacion`, `auditoria` y `notificacion` quedan idénticos (el barrido no escribe en la BD, ni marca, ni avisa).
//   - Dos corridas valen una; un cliente purgado en esta misma corrida no se barre aparte.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let admin: ContappDb;
let worker: ContappDb;
let e: Escenario;
const raices: string[] = [];

beforeAll(async () => {
  admin = crearDbAdmin();
  worker = crearDbRol("contapp_worker", 4);
  e = new Escenario(admin);
});

afterAll(async () => {
  await limpiarEliminaciones(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarFilas017(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([worker?.close(), admin?.close()]);
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});

/** `cliente_eliminacion` de un cliente YA purgado (no existe fila de `cliente`; D-5): purgada y con el storage marcado hace `dias`. */
async function sembrarPurgada(
  tenantId: string,
  clienteId: string,
  usuarioId: string,
  dias: number,
): Promise<void> {
  await admin.pool.query(
    `insert into cliente_eliminacion (tenant_id, cliente_id, solicitada_en, solicitada_por, purga_en, purgada_en, archivos_purgados_en)
     values ($1, $2, now() - ($3::int + 8) * interval '1 day', $4, now() - ($3::int + 1) * interval '1 day',
             now() - $3::int * interval '1 day', now() - $3::int * interval '1 day')`,
    [tenantId, clienteId, dias, usuarioId],
  );
}

/** md5 de las filas de las tablas que el barrido no puede tocar, para los estudios dados (texto SQL estático por tabla). */
const SQL_HUELLA = {
  cliente_eliminacion: `select count(*)::int as n, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '') as h
                          from (select * from cliente_eliminacion where tenant_id = any($1::uuid[])) x`,
  auditoria: `select count(*)::int as n, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '') as h
                from (select * from auditoria where tenant_id = any($1::uuid[])) x`,
  notificacion: `select count(*)::int as n, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '') as h
                   from (select * from notificacion where tenant_id = any($1::uuid[])) x`,
} as const;

async function huella(tenants: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [t, sql] of Object.entries(SQL_HUELLA)) {
    const r = await admin.pool.query(sql, [tenants]);
    out[t] = `${String(r.rows[0].n)}:${String(r.rows[0].h)}`;
  }
  return out;
}

function capturar() {
  const eventos: Array<EventoLog & { nivel: string }> = [];
  return {
    eventos,
    logger: {
      info: (x: EventoLog) => eventos.push({ ...x, nivel: "info" }),
      warn: (x: EventoLog) => eventos.push({ ...x, nivel: "warn" }),
      error: (x: EventoLog) => eventos.push({ ...x, nivel: "error" }),
    },
    de: (evento: string, tenantId: string, clienteId?: string) =>
      eventos.filter(
        (x) =>
          x.evento === evento &&
          x.tenant_id === tenantId &&
          (clienteId === undefined || x.cliente_id === clienteId),
      ),
  };
}

/** Storage local real en un directorio temporal; `sembrar` deja un objeto en cada área del cliente y devuelve las rutas. */
function almacen() {
  const raiz = mkdtempSync(join(tmpdir(), "t22-barrido-"));
  raices.push(raiz);
  const env = { STORAGE: "local", STORAGE_DIR: raiz };
  const s = crearStorage(env);
  return {
    raiz,
    purga: crearStoragePurga(env),
    existe: (ruta: string): boolean => existsSync(join(raiz, ruta)),
    sembrar: async (t: string, c: string): Promise<string[]> => {
      const rs = [
        rutaXml(t, c, randomUUID()),
        rutaArchivo(t, c, randomUUID()),
        rutaBuzon(t, c, randomUUID(), "pdf"),
      ];
      for (const r of rs) await s.guardar(r, Uint8Array.from([1, 2, 3]));
      return rs;
    },
  };
}

describe("CA-13: el barrido borra lo que reaparece bajo el prefijo de un cliente purgado hace menos de 30 días", () => {
  it("A (29 días) se barre; D (31 días), B (activo) y C (otro estudio) quedan intactos; la BD no cambia; dos corridas valen una", async () => {
    const T = await e.estudio();
    const F = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const B = await e.cliente(T);
    const C = await e.cliente(F);
    const A = randomUUID();
    const D = randomUUID();
    await sembrarPurgada(T, A, dueno, 29);
    await sembrarPurgada(T, D, dueno, 31);

    const st = almacen();
    const deA = await st.sembrar(T, A);
    const deD = await st.sembrar(T, D);
    const deB = await st.sembrar(T, B.id);
    const deC = await st.sembrar(F, C.id);
    const antes = await huella([T, F]);
    const c = capturar();
    const purgarClientes = await cargarPurgarClientes();

    const r1 = await purgarClientes({
      db: worker,
      storage: st.purga,
      logger: c.logger,
    });

    for (const ruta of deA) expect(st.existe(ruta), `A: ${ruta}`).toBe(false);
    for (const ruta of [...deD, ...deB, ...deC])
      expect(st.existe(ruta), `intacto: ${ruta}`).toBe(true);
    expect(
      await huella([T, F]),
      "cliente_eliminacion, auditoria y notificacion iguales",
    ).toEqual(antes);
    expect(r1).toMatchObject({ fallos: 0 });
    expect(
      (r1 as unknown as { barridos: number }).barridos,
    ).toBeGreaterThanOrEqual(1);
    expect(
      (r1 as unknown as { reaparecidos: number }).reaparecidos,
    ).toBeGreaterThanOrEqual(3);

    const deLaCorrida = c.de("cliente_barrido", T, A);
    expect(deLaCorrida).toHaveLength(1);
    expect(deLaCorrida[0]).toMatchObject({ nivel: "warn", objetos: 3 });
    expect(c.de("cliente_barrido", T, D), "D (> 30 días) no se barre").toEqual(
      [],
    );
    expect(c.de("cliente_barrido", T, B.id), "B (activo) no se barre").toEqual(
      [],
    );
    expect(
      c.de("cliente_barrido", F, C.id),
      "C (otro estudio, activo) no se barre",
    ).toEqual([]);
    expect(c.de("cliente_barrido_pendiente", T)).toEqual([]);

    // Segunda corrida: nada reaparecido -> no borra nada, sin avisos y con la BD igual.
    const c2 = capturar();
    await purgarClientes({ db: worker, storage: st.purga, logger: c2.logger });
    expect(c2.de("cliente_barrido", T, A)).toEqual([
      expect.objectContaining({ nivel: "info", objetos: 0 }),
    ]);
    for (const ruta of [...deD, ...deB, ...deC])
      expect(st.existe(ruta), `intacto: ${ruta}`).toBe(true);
    expect(await huella([T, F])).toEqual(antes);

    // Un objeto que reaparece después se borra en la corrida siguiente; D sigue intacto.
    const nuevo = await st.sembrar(T, A);
    const c3 = capturar();
    await purgarClientes({ db: worker, storage: st.purga, logger: c3.logger });
    for (const ruta of nuevo)
      expect(st.existe(ruta), `reaparecido: ${ruta}`).toBe(false);
    for (const ruta of deD) expect(st.existe(ruta), `D: ${ruta}`).toBe(true);
    expect(c3.de("cliente_barrido", T, A)).toEqual([
      expect.objectContaining({ nivel: "warn", objetos: 3 }),
    ]);
    expect(await huella([T, F])).toEqual(antes);
  });

  it("un objeto solo en el área `archivos` o solo en `buzon` de A también se borra (los 3 prefijos)", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = randomUUID();
    await sembrarPurgada(T, A, dueno, 5);
    const st = almacen();
    const todos = await st.sembrar(T, A);
    const c = capturar();
    const purgarClientes = await cargarPurgarClientes();
    await purgarClientes({ db: worker, storage: st.purga, logger: c.logger });
    for (const ruta of todos) expect(st.existe(ruta), ruta).toBe(false);
    expect(c.de("cliente_barrido", T, A)).toEqual([
      expect.objectContaining({ objetos: 3 }),
    ]);
  });

  it("los logs y el resultado no llevan rutas ni prefijos del storage", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = randomUUID();
    await sembrarPurgada(T, A, dueno, 2);
    const st = almacen();
    await st.sembrar(T, A);
    const c = capturar();
    const purgarClientes = await cargarPurgarClientes();
    const r = await purgarClientes({
      db: worker,
      storage: st.purga,
      logger: c.logger,
    });
    const volcado = JSON.stringify(c.eventos) + JSON.stringify(r);
    expect(volcado).not.toContain(st.raiz);
    expect(volcado).not.toMatch(/(archivos|xml|buzon)\//);
    expect(c.de("cliente_barrido", T, A)).toHaveLength(1);
  });

  it("un cliente purgado en esta misma corrida no se barre aparte: `cliente_archivos_purgados` y ningún `cliente_barrido`", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const V = await e.cliente(T);
    await e.credencial(T, V.id);
    await e.asignar(T, V.id, dueno);
    await sembrarEliminacion(admin, T, V.id, dueno, "vencida");
    const st = almacen();
    const deV = await st.sembrar(T, V.id);
    const c = capturar();
    const purgarClientes = await cargarPurgarClientes();

    const r = await purgarClientes({
      db: worker,
      storage: st.purga,
      logger: c.logger,
    });

    for (const ruta of deV) expect(st.existe(ruta), ruta).toBe(false);
    expect(c.de("cliente_archivos_purgados", T, V.id)).toHaveLength(1);
    expect(
      c.de("cliente_barrido", T, V.id),
      "ya se borró en esta corrida",
    ).toEqual([]);
    expect(r).toMatchObject({ fallos: 0, pendientes: 0 });

    // Al día siguiente (otra corrida) V ya es un purgado reciente: entra al barrido.
    const c2 = capturar();
    const nuevo = await st.sembrar(T, V.id);
    await purgarClientes({ db: worker, storage: st.purga, logger: c2.logger });
    for (const ruta of nuevo) expect(st.existe(ruta), ruta).toBe(false);
    expect(c2.de("cliente_barrido", T, V.id)).toEqual([
      expect.objectContaining({ nivel: "warn", objetos: 3 }),
    ]);
  });
});
