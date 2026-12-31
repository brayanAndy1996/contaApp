// Spec 075 (T2, rojo): migración 0117 y repositorio de la lectura completa del buzón, contra la BD real. Necesita DATABASE_URL y
// MIGRATIONS_DATABASE_URL: si faltan, FALLA (no se salta).
//
// CONTRATO que fijan estas pruebas (lo implementa T7 en `lectura-completa.ts`; todo con la `tx` de withTenant):
//   leerLecturaCompleta(tx, clienteId) -> { activa, activadaPor: nombre | null, activadaEn: Date | null } | null (cliente ajeno o
//     inexistente). Lo usan el backend y el worker (el worker solo necesita `activa`).
//   fijarLecturaCompleta(tx, clienteId, activa: boolean)  solo backend; quién = app.user_id del contexto. Sobre un cliente de otro
//     estudio no cambia nada (puede lanzar o no).
//   candidatosAperturaBuzon(tx, clienteId, tope) -> Array<{ id }>  tope > 10 => BuzonRepoError 22023.
//   marcarAperturaFallidaBuzon(tx, mensajeId)  worker.
import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type ContappDb, type Tx } from "../client";
import { ACCIONES_AUDITORIA_BD } from "../schema/auditoria";
import { BuzonRepoError } from "./errores";
import {
  candidatosAperturaBuzon,
  fijarLecturaCompleta,
  leerLecturaCompleta,
  marcarAperturaFallidaBuzon,
} from "./lectura-completa";
import {
  abrirAdmin,
  abrirBackend,
  exigirEntorno,
  sembrarEstudio,
  type Estudio,
} from "./soporte-prueba";

let admin: Pool;
let back: ContappDb;
let worker: ContappDb;
let A: Estudio;
let B: Estudio;

beforeAll(async () => {
  exigirEntorno();
  admin = abrirAdmin();
  back = abrirBackend();
  worker = createDb({ rolApp: "contapp_worker", poolMax: 2 });
  A = await sembrarEstudio(admin, { clientes: 4, semilla: 75 });
  B = await sembrarEstudio(admin, { clientes: 4, semilla: 57 });
}, 120_000);

afterAll(async () => {
  await A?.limpiar().catch(() => undefined);
  await B?.limpiar().catch(() => undefined);
  await back?.close();
  await worker?.close();
  await admin?.end();
});

// ---- Ayudas -------------------------------------------------------------------------------------------------------------------
const comoBackend = <T>(
  e: Estudio,
  fn: (tx: Tx) => Promise<T>,
  userId: string = e.dueno.id,
): Promise<T> => back.withTenant({ tenantId: e.tenantId, userId }, fn);

const comoWorker = <T>(e: Estudio, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  worker.withTenant({ tenantId: e.tenantId, userId: e.dueno.id }, fn);

async function nuevoCliente(e: Estudio): Promise<string> {
  const id = randomUUID();
  const ruc = `2${String(parseInt(randomBytes(5).toString("hex"), 16))
    .padStart(10, "0")
    .slice(-10)}`;
  await admin.query(
    "insert into cliente (id, tenant_id, ruc, razon_social) values ($1, $2, $3, $4)",
    [id, e.tenantId, ruc, `Cliente 075 ${id.slice(-6)}`],
  );
  return id;
}

async function columnas(clienteId: string): Promise<{
  completa: boolean;
  por: string | null;
  en: Date | null;
}> {
  const r = await admin.query(
    `select buzon_lectura_completa as completa, buzon_lectura_por as por, buzon_lectura_en as en
       from cliente where id = $1`,
    [clienteId],
  );
  return r.rows[0];
}

async function auditoriaLectura(
  clienteId: string,
): Promise<Array<Record<string, unknown>>> {
  const r = await admin.query(
    `select accion, actor_tipo, usuario_id, entidad, entidad_id, cliente_id, datos from auditoria
      where cliente_id = $1 and accion like 'buzon.lectura%' order by ocurrida_en, id`,
    [clienteId],
  );
  return r.rows;
}

const fijar = (e: Estudio, c: string, activa: boolean): Promise<unknown> =>
  comoBackend(e, (tx) => fijarLecturaCompleta(tx, c, activa));

interface OpMensaje {
  id?: string;
  fecha: string;
  leido?: boolean;
  conContenido?: boolean;
  fallida?: boolean;
}

async function mensaje(
  e: Estudio,
  clienteId: string,
  o: OpMensaje,
): Promise<string> {
  const id = o.id ?? randomUUID();
  const ruta = o.conContenido
    ? `buzon/${e.tenantId}/${clienteId}/${randomUUID()}.txt`
    : null;
  await admin.query(
    `insert into buzon_mensaje (id, tenant_id, cliente_id, id_sunat, asunto, remitente, fecha, categoria, critico,
        version_catalogo, avisado, leido_sunat, contenido_ruta, contenido_bytes, contenido_obtenido_en)
     values ($1, $2, $3, $4, 'Asunto 075', 'SUNAT', $5::timestamptz, 'otro', false, 1, false, $6, $7::text,
        case when $7::text is null then null else 10 end, case when $7::text is null then null else now() end)`,
    [id, e.tenantId, clienteId, `075-${id}`, o.fecha, o.leido ?? false, ruta],
  );
  if (o.fallida) {
    await admin.query(
      "update buzon_mensaje set apertura_auto_fallida_en = now() where id = $1",
      [id],
    );
  }
  return id;
}

const dia = (n: number): string =>
  `2026-12-${String(n).padStart(2, "0")}T12:00:00.000000Z`;

// ---- Columnas -----------------------------------------------------------------------------------------------------------------
describe("0117 · columnas de la casilla en cliente", () => {
  it("por omisión: desactivada, sin quién ni cuándo", async () => {
    const c = await nuevoCliente(A);
    expect(await columnas(c)).toEqual({ completa: false, por: null, en: null });
    expect(await comoBackend(A, (tx) => leerLecturaCompleta(tx, c))).toEqual({
      activa: false,
      activadaPor: null,
      activadaEn: null,
    });
  });

  it.each([
    [
      "activa sin fecha",
      "update cliente set buzon_lectura_completa = true where id = $1",
    ],
    [
      "fecha sin activar",
      "update cliente set buzon_lectura_en = now() where id = $1",
    ],
  ])("CHECK: %s se rechaza (23514)", async (_n, sql) => {
    const c = await nuevoCliente(A);
    await expect(
      comoBackend(A, (tx) => tx.query(sql, [c])),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("activar fija quién (usuario del contexto) y cuándo; desactivar los limpia", async () => {
    const c = await nuevoCliente(A);
    const antes = Date.now();
    await fijar(A, c, true);
    const v = await columnas(c);
    expect(v.completa).toBe(true);
    expect(v.por).toBe(A.dueno.id);
    expect(v.en!.getTime()).toBeGreaterThanOrEqual(antes - 60_000);
    const leido = await comoBackend(A, (tx) => leerLecturaCompleta(tx, c));
    expect(leido).toMatchObject({ activa: true, activadaPor: A.dueno.nombre });
    expect(leido!.activadaEn).toBeInstanceOf(Date);

    await fijar(A, c, false);
    expect((await columnas(c)).completa).toBe(false);
    expect((await columnas(c)).en).toBeNull();
    expect(
      await comoBackend(A, (tx) => leerLecturaCompleta(tx, c)),
    ).toMatchObject({ activa: false, activadaEn: null });
  });

  it("el worker lee la autorización vigente", async () => {
    const c = await nuevoCliente(A);
    await fijar(A, c, true);
    expect(
      (await comoWorker(A, (tx) => leerLecturaCompleta(tx, c)))?.activa,
    ).toBe(true);
    await fijar(A, c, false);
    expect(
      (await comoWorker(A, (tx) => leerLecturaCompleta(tx, c)))?.activa,
    ).toBe(false);
  });

  it("borrar al usuario que activó deja la autorización con `por` en null (FK on delete set null)", async () => {
    const c = await nuevoCliente(A);
    const u = randomUUID();
    await admin.query(
      "insert into usuario (id, email, nombre) values ($1, $2, 'Temporal 075')",
      [u, `t075-${u}@ejemplo.test`],
    );
    await comoBackend(A, (tx) => fijarLecturaCompleta(tx, c, true), u);
    await admin.query("delete from usuario where id = $1", [u]);
    expect(await columnas(c)).toMatchObject({ completa: true, por: null });
  });
});

// ---- Guarda -------------------------------------------------------------------------------------------------------------------
describe("0117 · solo contapp_backend cambia la casilla", () => {
  it.each([
    [
      "activar",
      false,
      "update cliente set buzon_lectura_completa = true, buzon_lectura_en = now() where id = $1",
    ],
    [
      "desactivar",
      true,
      "update cliente set buzon_lectura_completa = false, buzon_lectura_en = null where id = $1",
    ],
    [
      "cambiar cuándo",
      true,
      "update cliente set buzon_lectura_en = now() - interval '1 day' where id = $1",
    ],
    [
      "borrar quién",
      true,
      "update cliente set buzon_lectura_por = null where id = $1",
    ],
  ])("el worker no puede %s (42501)", async (_n, activa, sql) => {
    const c = await nuevoCliente(A);
    await fijar(A, c, true);
    if (!activa) await fijar(A, c, false);
    const previo = await columnas(c);
    await expect(
      comoWorker(A, (tx) => tx.query(sql, [c])),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await columnas(c)).toEqual(previo);
  });

  it("el worker sigue pudiendo actualizar el resto del cliente", async () => {
    const c = await nuevoCliente(A);
    await fijar(A, c, true);
    const r = await comoWorker(A, (tx) =>
      tx.query(
        "update cliente set zona = zona, buzon_lectura_completa = buzon_lectura_completa where id = $1",
        [c],
      ),
    );
    expect(r.rowCount).toBe(1);
  });
});

// ---- Auditoría ----------------------------------------------------------------------------------------------------------------
describe("0117 · auditoría de la casilla (CA-3)", () => {
  it("las dos acciones están en el catálogo de la BD", () => {
    expect(ACCIONES_AUDITORIA_BD).toContain("buzon.lectura_activada");
    expect(ACCIONES_AUDITORIA_BD).toContain("buzon.lectura_desactivada");
  });

  it("activar y desactivar dejan una fila cada uno, con actor, antes y después", async () => {
    const c = await nuevoCliente(A);
    await fijar(A, c, true);
    await fijar(A, c, false);
    const base = {
      actor_tipo: "usuario",
      usuario_id: A.dueno.id,
      cliente_id: c,
      entidad: "cliente",
      entidad_id: c,
    };
    expect(await auditoriaLectura(c)).toEqual([
      {
        ...base,
        accion: "buzon.lectura_activada",
        datos: { antes: false, despues: true },
      },
      {
        ...base,
        accion: "buzon.lectura_desactivada",
        datos: { antes: true, despues: false },
      },
    ]);
  });

  it("si no cambia, no hay fila", async () => {
    const c = await nuevoCliente(A);
    await fijar(A, c, false);
    expect(await auditoriaLectura(c)).toHaveLength(0);
    await fijar(A, c, true);
    await fijar(A, c, true);
    await comoBackend(A, (tx) =>
      tx.query(
        "update cliente set razon_social = 'Otro nombre 075' where id = $1",
        [c],
      ),
    );
    expect(await auditoriaLectura(c)).toHaveLength(1);
  });
});

// ---- RLS ----------------------------------------------------------------------------------------------------------------------
describe("0117 · otro estudio no la lee ni la cambia (CA-2)", () => {
  it("leer devuelve null, fijar y UPDATE directo no cambian nada ni auditan", async () => {
    const c = await nuevoCliente(A);
    await fijar(A, c, true);
    const previo = await columnas(c);
    expect(await comoBackend(B, (tx) => leerLecturaCompleta(tx, c))).toBeNull();
    expect(await comoWorker(B, (tx) => leerLecturaCompleta(tx, c))).toBeNull();
    await fijar(B, c, false).catch(() => undefined);
    const r = await comoBackend(B, (tx) =>
      tx.query(
        "update cliente set buzon_lectura_completa = false, buzon_lectura_en = null where id = $1",
        [c],
      ),
    );
    expect(r.rowCount).toBe(0);
    expect(await columnas(c)).toEqual(previo);
    expect(await auditoriaLectura(c)).toHaveLength(1);
  });
});

// ---- Permiso ------------------------------------------------------------------------------------------------------------------
describe("0117 · permiso buzon.autorizar_lectura", () => {
  const P = "buzon.autorizar_lectura";
  const texto = async (sql: string, v: unknown[] = []): Promise<string[]> =>
    (await admin.query(sql, v)).rows[0].p;
  const valida = async (p: string[]): Promise<boolean> =>
    (
      await admin.query("select acceso.combinacion_valida($1::text[]) as v", [
        p,
      ])
    ).rows[0].v;

  it("está en los asignables, justo después de buzon.atender", async () => {
    const p = await texto("select acceso.permisos_asignables() as p");
    expect(p).toContain(P);
    expect(p[p.indexOf("buzon.atender") + 1]).toBe(P);
  });

  it("lo reciben Dueño y Administrador; Contador, Asistente y Lectura no", async () => {
    const de = (rol: string): Promise<string[]> =>
      texto("select acceso.permisos_sistema($1) as p", [rol]);
    expect(await de("dueno")).toContain(P);
    expect(await de("admin")).toContain(P);
    for (const rol of ["contador", "asistente", "lectura"]) {
      expect(await de(rol)).not.toContain(P);
    }
  });

  it("requiere buzon.ver y clientes.ver", async () => {
    expect(await texto("select acceso.permisos_asignables() as p")).toContain(
      P,
    );
    expect(await valida([P])).toBe(false);
    expect(await valida([P, "clientes.ver"])).toBe(false);
    expect(await valida([P, "buzon.ver"])).toBe(false);
    expect(await valida([P, "buzon.ver", "clientes.ver"])).toBe(true);
  });

  it("un rol propio puede recibirlo (CHECK rol_permiso_catalogo)", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      const rol = randomUUID();
      await c.query(
        "insert into rol (tenant_id, id, nombre, alcance) values ($1, $2, 'Rol 075', 'global')",
        [A.tenantId, rol],
      );
      await c.query(
        "insert into rol_permiso (tenant_id, rol_id, permiso) values ($1, $2, $3)",
        [A.tenantId, rol, P],
      );
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});

// ---- Candidatos ---------------------------------------------------------------------------------------------------------------
describe("0117 · candidatosAperturaBuzon", () => {
  const ids = async (e: Estudio, c: string, tope = 10): Promise<string[]> =>
    (await comoWorker(e, (tx) => candidatosAperturaBuzon(tx, c, tope))).map(
      (m) => m.id,
    );

  it("10 como máximo, los más recientes primero, leídos y no; fuera los con contenido, los fallidos y los de otro cliente", async () => {
    const c = await nuevoCliente(A);
    const otro = await nuevoCliente(A);
    const elegibles: string[] = [];
    for (let n = 1; n <= 12; n++) {
      elegibles.push(
        await mensaje(A, c, { fecha: dia(n), leido: n % 2 === 0 }),
      );
    }
    await mensaje(A, c, { fecha: dia(20), conContenido: true });
    await mensaje(A, c, { fecha: dia(21), fallida: true });
    await mensaje(A, otro, { fecha: dia(22) });
    expect(await ids(A, c)).toEqual(elegibles.slice(2).reverse());
    expect(await ids(A, c, 3)).toEqual(elegibles.slice(9).reverse());
  });

  it("a igual fecha, id descendente", async () => {
    const c = await nuevoCliente(A);
    const par = [randomUUID(), randomUUID()].sort();
    for (const id of par) await mensaje(A, c, { id, fecha: dia(5) });
    expect(await ids(A, c)).toEqual([...par].reverse());
  });

  it("rechaza un tope mayor que 10", async () => {
    const c = await nuevoCliente(A);
    expect(await ids(A, c)).toEqual([]);
    const e = await ids(A, c, 11).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BuzonRepoError);
    expect((e as BuzonRepoError).codigo).toBe("22023");
  });

  it("T14 r2: rechaza un enfriamiento que no sea un entero de 1 a 720 horas", async () => {
    const c = await nuevoCliente(A);
    for (const horas of [0, -1, 1.5, 721]) {
      const e = await comoWorker(A, (tx) => candidatosAperturaBuzon(tx, c, 10, horas)).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(BuzonRepoError);
      expect((e as BuzonRepoError).codigo).toBe("22023");
    }
  });

  it("T14 r2: con un enfriamiento de 1 h, el marcado hace 2 h vuelve (detrás de los nunca marcados)", async () => {
    const c = await nuevoCliente(A);
    const viejo = await mensaje(A, c, { fecha: dia(2) });
    const marcado = await mensaje(A, c, { fecha: dia(3) });
    await admin.query("update buzon_mensaje set apertura_auto_fallida_en = now() - interval '2 hours' where id = $1", [marcado]);
    expect((await comoWorker(A, (tx) => candidatosAperturaBuzon(tx, c, 10, 1))).map((m) => m.id)).toEqual([viejo, marcado]);
    expect(await ids(A, c)).toEqual([viejo]);
  });

  it("solo el estudio del contexto: desde otro estudio no hay candidatos", async () => {
    const c = await nuevoCliente(A);
    const m = await mensaje(A, c, { fecha: dia(3) });
    expect(await ids(A, c)).toEqual([m]);
    expect(await ids(B, c)).toEqual([]);
  });
});

// ---- Marca de fallo -----------------------------------------------------------------------------------------------------------
describe("0117 · marca de apertura automática fallida", () => {
  const fila = async (id: string): Promise<Record<string, unknown>> =>
    (
      await admin.query(
        "select to_jsonb(m) as f from buzon_mensaje m where id = $1",
        [id],
      )
    ).rows[0].f;

  it("el worker la fija, sin tocar nada más, y el mensaje deja de ser candidato", async () => {
    const c = await nuevoCliente(A);
    const m = await mensaje(A, c, { fecha: dia(4) });
    const antes = await fila(m);
    expect(antes).toHaveProperty("apertura_auto_fallida_en", null);
    await comoWorker(A, (tx) => marcarAperturaFallidaBuzon(tx, m));
    const despues = await fila(m);
    expect(despues.apertura_auto_fallida_en).not.toBeNull();
    expect({ ...despues, apertura_auto_fallida_en: null }).toEqual(antes);
    expect(
      await comoWorker(A, (tx) => candidatosAperturaBuzon(tx, c, 10)),
    ).toEqual([]);
  });

  it("desde otro estudio no marca nada", async () => {
    const c = await nuevoCliente(A);
    const m = await mensaje(A, c, { fecha: dia(4) });
    await comoWorker(B, (tx) => marcarAperturaFallidaBuzon(tx, m)).catch(
      () => undefined,
    );
    expect(await fila(m)).toHaveProperty("apertura_auto_fallida_en", null);
  });

  it("en buzon_mensaje el worker solo gana el UPDATE de esa columna; el backend ninguno", async () => {
    const de = async (rol: string): Promise<string[]> =>
      (
        await admin.query(
          `select column_name from information_schema.column_privileges
            where table_schema = 'public' and table_name = 'buzon_mensaje' and grantee = $1 and privilege_type = 'UPDATE'
            order by column_name`,
          [rol],
        )
      ).rows.map((r) => r.column_name);
    expect(await de("contapp_worker")).toEqual([
      "apertura_auto_fallida_en",
      "contenido_bytes",
      "contenido_obtenido_en",
      "contenido_ruta",
      "leido_sunat",
      "ultima_captura_en",
    ]);
    expect(await de("contapp_backend")).toEqual([]);
  });
});
