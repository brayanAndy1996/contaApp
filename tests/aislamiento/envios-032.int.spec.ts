// Spec 032 (T2, rojo): BD del envio a SUNAT contra la BD real (R-2, R-5, R-7; CA-2, CA-8, CA-12; P-6, P-10; plan «Tabla envio_sire»).
// Cubre las tres tablas (columnas, RLS ENABLE + FORCE, grants exactos, CHECK, unico parcial de un envio en curso), la bandera por
// estudio, `preparar` y `confirmar` (confirmacion de un solo uso), la maquina de estados (`transicionar`, R-3), el periodo `enviado`,
// la guarda R-7 en BD, el reenvio desde `incierto` (P-11, D-4), la auditoria dentro de las funciones (D-1), la purga del cliente (D-5), la
// concurrencia y el aislamiento por estudio. El contrato completo (nombres, firmas, SQLSTATE) esta en el encabezado de
// `envios-soporte.ts`. Hasta T8 fallan por tabla o funcion ausente. Solo datos sinteticos.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, abrirApp, llamar } from "./auth-soporte";
import { enRevertida } from "./auditoria-soporte";
import { conExecute, infoFuncion } from "./buzon-soporte";
import { crearDb } from "./trabajos-soporte";
import { type ContappDb } from "./soporte";
import { EscenarioPlanes } from "./planes-soporte";
import {
  checksDe,
  columnasDe,
  fksDe,
  grantsTabla,
  rlsDe,
  unicasDe,
} from "./archivos-catalogo";
import { datosArchivo, INSERTAR_ARCHIVO, valoresArchivo } from "./archivos-soporte";
import {
  correr,
  EN_CURSO,
  ESTADOS_ENVIO,
  EscenarioEnvios,
  FINALES,
  FIRMAS,
  ROLES_EXEC,
  SQL,
  TABLAS_ENVIO,
  veredicto,
  type EstadoEnvio,
  type Libro,
  type Listo,
  type Resultado,
} from "./envios-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioEnvios;
let ep: EscenarioPlanes;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;
let ux2: string;
let uy: string;

beforeAll(async () => {
  admin = abrirAdmin(12);
  app = abrirApp(4);
  ec = new EscenarioEnvios(admin);
  ep = new EscenarioPlanes(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  ux2 = (await ec.miembro(X, "contador")).id;
  uy = await ec.usuarioDe(Y);
  backend = crearDb("contapp_backend", 8);
  worker = crearDb("contapp_worker", 6);
}, 60_000);

afterAll(async () => {
  await ep?.limpiar();
  await ec?.limpiar();
  await Promise.all(
    [backend?.close(), worker?.close()].map((d) => d?.catch(() => undefined)),
  );
  await app?.end();
  await admin?.end();
});

// ---- Ayudas ---------------------------------------------------------------------------------------------------------------------
/** Cliente con version oficial y periodo `generado`, con la bandera del estudio X encendida. */
async function listoX(libro: Libro = "compras", periodo = "202610"): Promise<Listo> {
  await ec.bandera(X, true);
  return ec.listo(X, ux, { libro, periodo });
}

const preparar = (
  l: Listo,
  o: { db?: ContappDb; tenant?: string; user?: string | undefined; archivo?: string | null; operacion?: "reemplazar" | "aceptar" | "preliminar" } = {},
): Promise<Resultado> =>
  correr(
    o.db ?? backend,
    { tenantId: o.tenant ?? X, ...("user" in o ? { userId: o.user } : { userId: ux }) } as {
      tenantId: string;
      userId?: string;
    },
    SQL.preparar,
    [l.c.id, l.archivo.periodo, l.archivo.libro, o.operacion ?? "reemplazar", o.archivo === undefined ? l.archivo.id : o.archivo],
  );

async function confirmable(l: Listo, o: { tenant?: string; user?: string; operacion?: "reemplazar" | "aceptar" | "preliminar" } = {}): Promise<string> {
  const r = await preparar(l, { tenant: o.tenant ?? X, user: o.user ?? ux, ...(o.operacion === undefined ? {} : { operacion: o.operacion }) });
  expect(veredicto(r), "preparar debe salir bien (control)").toBe("ok");
  return (r as { ok: true; rows: { id: string }[] }).rows[0].id;
}

const confirmar = (
  id: string,
  sha: Buffer,
  periodo: string,
  o: { tenant?: string; user?: string | undefined } = {},
): Promise<Resultado> =>
  correr(
    backend,
    { tenantId: o.tenant ?? X, ...("user" in o ? { userId: o.user } : { userId: ux }) } as {
      tenantId: string;
      userId?: string;
    },
    SQL.confirmar,
    [id, sha, periodo],
  );

/** Confirma con los datos correctos de `l`. */
const confirmarOk = (id: string, l: Listo, o: { tenant?: string; user?: string } = {}) =>
  confirmar(id, l.archivo.sha256Zip, l.archivo.periodo, o);

async function envioDe(l: Listo, o: { tenant?: string; user?: string } = {}): Promise<string> {
  const id = await confirmable(l, o);
  const r = await confirmarOk(id, l, o);
  expect(veredicto(r), "confirmar debe salir bien (control)").toBe("ok");
  return (r as { ok: true; rows: { id: string }[] }).rows[0].id;
}

const transicionar = (
  envioId: string,
  hacia: string | null,
  o: { cod?: string | null; ticket?: string | null; proxima?: string | null; errores?: unknown; tenant?: string } = {},
): Promise<Resultado> =>
  correr(worker, { tenantId: o.tenant ?? X }, SQL.transicionar, [
    envioId,
    hacia,
    o.cod ?? null,
    o.ticket ?? null,
    o.proxima ?? null,
    o.errores === undefined || o.errores === null ? null : JSON.stringify(o.errores),
  ]);

const ERRORES_2 = [
  { cod: "1024", mensaje: "El archivo fue previamente enviado", linea: 3 },
  { cod: "1044", mensaje: "El nombre del archivo no es valido" },
];
const TICKET = "20261000012345";
/** Los estados que ya recibieron ticket de SUNAT (un `incierto` o un `subiendo` todavia no). */
const CON_TICKET: readonly EstadoEnvio[] = ["en_proceso", "con_errores", "sin_errores", "sin_respuesta", "estado_desconocido"];
const ticketDe = (e: EstadoEnvio): string | null => (CON_TICKET.includes(e) ? TICKET : null);
const ENMEDIO = () => new Date(Date.now() + 5_000).toISOString();

/** Inserta con el superusuario y siempre revierte: devuelve `ok` o el SQLSTATE. */
async function crudo(tabla: string, valores: Record<string, unknown>): Promise<string> {
  const cols = Object.keys(valores);
  const c = await admin.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      `insert into ${tabla} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(valores),
    );
    return "ok";
  } catch (e) {
    return String((e as { code?: string }).code ?? "sin_codigo");
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release();
  }
}

async function baseEnvio(o: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const c = await ec.cliente(X);
  return {
    tenant_id: X,
    cliente_id: c.id,
    periodo: "202610",
    libro: "compras",
    operacion: "aceptar",
    estado: "pendiente",
    creado_por: ux,
    ...o,
  };
}

/** Dos envios del mismo (cliente, periodo, libro) en una transaccion que se revierte: el codigo del segundo. */
async function segundoEnvio(
  e1: EstadoEnvio,
  e2: EstadoEnvio,
  o: { op2?: string; libro2?: Libro } = {},
): Promise<string> {
  const c = await ec.cliente(X);
  const f = (estado: string, operacion: string, libro: string) => ({
    tenant_id: X,
    cliente_id: c.id,
    periodo: "202610",
    libro,
    operacion,
    estado,
    creado_por: ux,
  });
  const cx = await admin.connect();
  try {
    await cx.query("BEGIN");
    const ins = async (v: Record<string, unknown>) =>
      cx.query(
        `insert into envio_sire (${Object.keys(v).join(", ")}) values (${Object.keys(v).map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(v),
      );
    await ins(f(e1, "aceptar", "compras"));
    await ins(f(e2, o.op2 ?? "aceptar", o.libro2 ?? "compras"));
    return "ok";
  } catch (e) {
    return String((e as { code?: string }).code ?? "sin_codigo");
  } finally {
    await cx.query("ROLLBACK").catch(() => undefined);
    cx.release();
  }
}

const SQL_REABRIR = (libro: Libro, hacia = "abierto") =>
  `update ${libro === "compras" ? "compra_periodo" : "venta_periodo"} set estado = '${hacia}', marcado_por = $3, marcado_en = now()
    where cliente_id = $1 and periodo = $2`;

// =================================================================================================
describe("0106 · columnas y tipos de las tres tablas (R-2, R-5, R-8)", () => {
  it("envio_sire tiene las columnas del plan con sus tipos; los datos del ticket y del archivo son opcionales", async () => {
    const cols = await columnasDe(admin, "envio_sire");
    const por = Object.fromEntries(cols.map((c) => [c.column_name, c]));
    expect(Object.keys(por), "falta la tabla envio_sire (migracion 0106)").not.toHaveLength(0);
    for (const n of [
      "id", "tenant_id", "cliente_id", "periodo", "libro", "operacion", "archivo_id", "sha256_zip", "nom_archivo",
      "estado", "num_ticket", "cod_estado_sunat", "proxima_consulta", "sin_coincidencia_en", "creado_por", "creado_en",
      "actualizado_en",
    ])
      expect(por[n], `columna ${n}`).toBeDefined();
    expect(por.id.data_type).toBe("uuid");
    expect(por.periodo.data_type).toBe("character");
    expect(por.sha256_zip.data_type).toBe("bytea");
    expect(por.proxima_consulta.data_type).toBe("timestamp with time zone");
    expect(por.sin_coincidencia_en.data_type).toBe("timestamp with time zone");
    expect(por.creado_en.data_type).toBe("timestamp with time zone");
    for (const n of ["archivo_id", "sha256_zip", "nom_archivo", "num_ticket", "cod_estado_sunat", "proxima_consulta", "sin_coincidencia_en"])
      expect(por[n].is_nullable, n).toBe("YES");
    for (const n of ["id", "tenant_id", "cliente_id", "periodo", "libro", "operacion", "estado", "creado_por", "creado_en"])
      expect(por[n].is_nullable, n).toBe("NO");
    expect(por.estado.defecto ?? "").toContain("pendiente");
  });

  it("envio_sire_error y envio_confirmacion tienen las columnas del plan", async () => {
    const e = Object.fromEntries((await columnasDe(admin, "envio_sire_error")).map((c) => [c.column_name, c]));
    expect(Object.keys(e), "falta la tabla envio_sire_error").not.toHaveLength(0);
    for (const n of ["id", "tenant_id", "envio_id", "cod", "mensaje", "linea", "creado_en"])
      expect(e[n], `envio_sire_error.${n}`).toBeDefined();
    expect(e.linea.is_nullable).toBe("YES");
    expect(e.mensaje.is_nullable).toBe("NO");

    const f = Object.fromEntries((await columnasDe(admin, "envio_confirmacion")).map((c) => [c.column_name, c]));
    expect(Object.keys(f), "falta la tabla envio_confirmacion").not.toHaveLength(0);
    for (const n of [
      "id", "tenant_id", "cliente_id", "periodo", "libro", "operacion", "archivo_id", "sha256_zip", "usuario_id",
      "creada_en", "expira_en", "usada_en", "envio_id",
    ])
      expect(f[n], `envio_confirmacion.${n}`).toBeDefined();
    for (const n of ["usada_en", "envio_id", "archivo_id", "sha256_zip"]) expect(f[n].is_nullable, n).toBe("YES");
    for (const n of ["usuario_id", "creada_en", "expira_en"]) expect(f[n].is_nullable, n).toBe("NO");
  });

  it("ninguna columna puede guardar secretos, cabeceras ni cuerpos crudos (R-8, CA-11)", async () => {
    for (const t of TABLAS_ENVIO) {
      const cols = (await columnasDe(admin, t)).map((c) => c.column_name);
      expect(cols, `falta la tabla ${t}`).not.toHaveLength(0);
      for (const n of cols)
        expect(n, `${t}.${n}`).not.toMatch(/token|clave|secret|password|contrasena|cuerpo|body|header|cabecera|crudo|raw/i);
    }
  });

  it("tenant.escritura_sire: boolean NOT NULL, apagada por defecto (P-6)", async () => {
    const c = (await columnasDe(admin, "tenant")).find((x) => x.column_name === "escritura_sire");
    expect(c, "falta tenant.escritura_sire").toBeDefined();
    expect(c?.data_type).toBe("boolean");
    expect(c?.is_nullable).toBe("NO");
    expect(c?.defecto).toBe("false");
  });
});

// =================================================================================================
describe("0106 · RLS ENABLE + FORCE, dueno y grants exactos (CA-12)", () => {
  it.each(TABLAS_ENVIO)("%s: RLS habilitada y forzada, tenant_isolation FOR ALL sobre app.tenant_id, dueno contapp_migrator", async (t) => {
    const { tabla, politicas } = await rlsDe(admin, t);
    expect(tabla, `falta la tabla ${t} (0106)`).toBeDefined();
    expect(tabla).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true, dueno: "contapp_migrator" });
    expect(politicas.map((p) => p.polname)).toEqual(["tenant_isolation"]);
    expect(politicas[0].polcmd).toBe("*");
    expect(politicas[0].usando).toContain("app.tenant_id");
    expect(politicas[0].con_check).toContain("app.tenant_id");
  });

  // D-5: contapp_purgador (purga del cliente de 037) tiene EXACTAMENTE SELECT y DELETE en las tres tablas (aclexplode ordena por texto).
  it.each([
    ["envio_sire", { contapp_backend: ["SELECT"], contapp_worker: ["SELECT"], contapp_purgador: ["DELETE", "SELECT"] }],
    ["envio_sire_error", { contapp_backend: ["SELECT"], contapp_worker: ["SELECT"], contapp_purgador: ["DELETE", "SELECT"] }],
    ["envio_confirmacion", { contapp_backend: ["SELECT"], contapp_purgador: ["DELETE", "SELECT"] }],
  ] as const)("%s: grants de tabla exactos (nadie escribe directo; ni PUBLIC, app, platform ni auth; purgador SELECT y DELETE)", async (t, esperado) => {
    const g = await grantsTabla(admin, t);
    expect(Object.keys(g), `falta la tabla ${t}`).not.toHaveLength(0);
    expect(g).toEqual(esperado);
  });

  it.each(TABLAS_ENVIO)("%s: ni INSERT ni UPDATE por columna, ni DELETE ni TRUNCATE para el backend o el worker", async (t) => {
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_app", "contapp_platform"]) {
      for (const p of ["INSERT", "UPDATE"]) {
        const r = await admin.query(`select has_any_column_privilege($1::name, $2::regclass, $3) as v`, [rol, `public.${t}`, p]);
        expect(r.rows[0].v, `${rol} ${p} ${t}`).toBe(false);
      }
      for (const p of ["DELETE", "TRUNCATE"]) {
        const r = await admin.query(`select has_table_privilege($1::name, $2::regclass, $3) as v`, [rol, `public.${t}`, p]);
        expect(r.rows[0].v, `${rol} ${p} ${t}`).toBe(false);
      }
    }
  });

  it("tenant.escritura_sire: ningun rol de la app puede actualizarla (solo el super-admin, por funcion)", async () => {
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_app", "contapp_platform"]) {
      const r = await admin.query(
        "select has_column_privilege($1::name, 'public.tenant'::regclass, 'escritura_sire', 'UPDATE') as v",
        [rol],
      );
      expect(r.rows[0].v, `${rol} no actualiza tenant.escritura_sire`).toBe(false);
    }
  });
});

// =================================================================================================
describe("0106 · llaves, unicas y CHECK (catalogo y datos)", () => {
  it("FK compuestas: cliente y membresia; el archivo apunta a archivo_generado; el error y la confirmacion a su envio y su usuario", async () => {
    const e = await fksDe(admin, "envio_sire");
    expect(e.length, "falta la tabla envio_sire").toBeGreaterThan(0);
    const c = e.find((f) => f.destino === "cliente");
    expect([c?.columnas, c?.destinos]).toEqual([["tenant_id", "cliente_id"], ["tenant_id", "id"]]);
    const m = e.find((f) => f.destino === "membresia" && f.columnas.includes("creado_por"));
    expect([m?.columnas, m?.destinos]).toEqual([["tenant_id", "creado_por"], ["tenant_id", "usuario_id"]]);
    expect(e.some((f) => f.destino === "archivo_generado" && f.columnas.includes("archivo_id"))).toBe(true);

    const r = await fksDe(admin, "envio_sire_error");
    const x = r.find((f) => f.destino === "envio_sire");
    expect([x?.columnas, x?.destinos]).toEqual([["tenant_id", "envio_id"], ["tenant_id", "id"]]);

    const k = await fksDe(admin, "envio_confirmacion");
    const u = k.find((f) => f.destino === "membresia" && f.columnas.includes("usuario_id"));
    expect([u?.columnas, u?.destinos]).toEqual([["tenant_id", "usuario_id"], ["tenant_id", "usuario_id"]]);
    expect(k.some((f) => f.destino === "cliente")).toBe(true);
  });

  it("indice unico PARCIAL (tenant_id, cliente_id, periodo, libro) sobre los 6 estados no finales (R-2, P-11)", async () => {
    const u = await unicasDe(admin, "envio_sire");
    expect(u.length, "falta la tabla").toBeGreaterThan(0);
    const p = u.find((x) => x.columnas.join(",") === "tenant_id,cliente_id,periodo,libro");
    expect(p, "falta el unico parcial").toBeDefined();
    expect(p?.parcial, "debe ser parcial").toBeTruthy();
  });

  it("los CHECK de envio_sire existen (estado, operacion, libro, periodo, sha256)", async () => {
    const defs = (await checksDe(admin, "envio_sire")).map((c) => c.def).join("\n");
    expect(defs, "falta la tabla").not.toBe("");
    for (const p of ["estado", "operacion", "libro", "periodo", "sha256_zip"]) expect(defs, p).toContain(p);
  });

  it("el dato base es valido (control)", async () => {
    expect(await crudo("envio_sire", await baseEnvio())).toBe("ok");
  });

  it.each(ESTADOS_ENVIO)("estado %s es aceptado", async (estado) => {
    expect(await crudo("envio_sire", await baseEnvio({ estado }))).toBe("ok");
  });

  it.each([
    ["estado inventado", { estado: "terminado" }],
    ["operacion inventada", { operacion: "borrar" }],
    ["libro fuera de compras|ventas", { libro: "otros" }],
    ["periodo con guion", { periodo: "2026-1" }],
    ["periodo con mes 13", { periodo: "202613" }],
    ["sha256 de 31 bytes", { sha256_zip: Buffer.alloc(31, 1) }],
    ["reemplazar sin archivo_id", { operacion: "reemplazar", sha256_zip: Buffer.alloc(32, 1), nom_archivo: "x.zip" }],
    ["reemplazar sin sha256", { operacion: "reemplazar", archivo_id: null, nom_archivo: "x.zip" }],
    ["reemplazar sin nombre de archivo", { operacion: "reemplazar", sha256_zip: Buffer.alloc(32, 1) }],
  ])("CHECK: %s -> 23514", async (_n, o) => {
    expect(await crudo("envio_sire", await baseEnvio(o))).toBe("23514");
  });

  it("FK: cliente de otro estudio, creador que no es miembro y archivo inexistente -> 23503", async () => {
    const ajeno = await ec.cliente(Y);
    expect(await crudo("envio_sire", await baseEnvio({ cliente_id: ajeno.id }))).toBe("23503");
    expect(await crudo("envio_sire", await baseEnvio({ creado_por: uy }))).toBe("23503");
    expect(
      await crudo("envio_sire", await baseEnvio({
        operacion: "reemplazar",
        archivo_id: randomUUID(),
        sha256_zip: Buffer.alloc(32, 1),
        nom_archivo: "x.zip",
      })),
    ).toBe("23503");
  });

  it("P-11: EN_CURSO son los 6 no finales y FINALES los 5 finales, disjuntos, y juntos son los 11 estados", () => {
    expect([...EN_CURSO].sort()).toEqual(["en_proceso", "estado_desconocido", "incierto", "pendiente", "sin_respuesta", "subiendo"]);
    expect([...FINALES].sort()).toEqual(["cancelado", "con_errores", "rechazado", "requiere_no_domiciliados", "sin_errores"]);
    expect([...EN_CURSO, ...FINALES].sort()).toEqual([...ESTADOS_ENVIO].sort());
  });

  it.each(EN_CURSO)("R-2: un envio %s ocupa el lugar: un segundo en curso del mismo (cliente, periodo, libro) -> 23505", async (e1) => {
    expect(await segundoEnvio(e1, "pendiente")).toBe("23505");
  });

  it("R-2: el segundo no puede ser de otra operacion mientras el primero siga en curso", async () => {
    expect(await segundoEnvio("en_proceso", "pendiente", { op2: "preliminar" })).toBe("23505");
  });

  it.each(FINALES)("R-2: tras un envio %s se puede crear otro del mismo (cliente, periodo, libro)", async (e1) => {
    expect(await segundoEnvio(e1, "pendiente")).toBe("ok");
  });

  it("R-2: dos finales conviven y otro libro del mismo periodo no choca", async () => {
    expect(await segundoEnvio("con_errores", "rechazado")).toBe("ok");
    expect(await segundoEnvio("pendiente", "pendiente", { libro2: "ventas" })).toBe("ok");
  });

  describe("envio_sire_error (R-8)", () => {
    /** Inserta `n` errores con el mensaje dado en un envio y revierte: `ok` o el SQLSTATE. */
    async function errores(n: number, mensaje: string, cod = "1024"): Promise<string> {
      const c = await ec.cliente(X);
      const cx = await admin.connect();
      try {
        await cx.query("BEGIN");
        const e = await cx.query(
          `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, estado, creado_por)
           values ($1, $2, '202610', 'compras', 'aceptar', 'rechazado', $3) returning id`,
          [X, c.id, ux],
        );
        await cx.query(
          `insert into envio_sire_error (tenant_id, envio_id, cod, mensaje) select $1::uuid, $2::uuid, $3::text, $4::text from generate_series(1, $5::int)`,
          [X, e.rows[0].id, cod, mensaje, n],
        );
        return "ok";
      } catch (err) {
        return String((err as { code?: string }).code ?? "sin_codigo");
      } finally {
        await cx.query("ROLLBACK").catch(() => undefined);
        cx.release();
      }
    }

    it("mensaje de 1 a 500 caracteres; cod no vacio", async () => {
      expect(await errores(1, "x".repeat(500))).toBe("ok");
      expect(await errores(1, "x".repeat(501))).toBe("23514");
      expect(await errores(1, "")).toBe("23514");
      expect(await errores(1, "valido", "")).toBe("23514");
    });

    it("hasta 200 por envio; el 201 se rechaza", async () => {
      expect(await errores(200, "valido")).toBe("ok");
      expect(await errores(201, "valido")).not.toBe("ok");
    });
  });
});

// =================================================================================================
// 0112 (H-T23-3): la función exige el segundo factor verificado, como `@SoloPlataforma` (029 U1).
async function administradorVerificado(): Promise<Awaited<ReturnType<typeof ep.administrador>>> {
  const a = await ep.administrador();
  await admin.query("update auth.sesion set factor = 'verificado' where token_hash = $1", [a.sesion]);
  return a;
}

describe("0106 · bandera de escritura por estudio (P-6, R-4)", () => {
  it("un estudio nuevo nace con la escritura apagada", async () => {
    const z = (await ec.estudio()).id;
    const r = await admin.query("select escritura_sire from tenant where id = $1", [z]);
    expect(r.rows[0]?.escritura_sire, "falta tenant.escritura_sire").toBe(false);
  });

  it("el super-admin la enciende y la apaga; solo cambia la de ese estudio", async () => {
    const a = await administradorVerificado();
    const z = (await ec.estudio()).id;
    const otro = (await ec.estudio()).id;
    const on = await llamar(app, SQL.bandera, [a.sesion, z, true]);
    expect(on.ok, JSON.stringify(on)).toBe(true);
    expect(on.ok && on.rows[0].habilitada).toBe(true);
    const f = async (t: string) => (await admin.query("select escritura_sire as v from tenant where id = $1", [t])).rows[0].v;
    expect([await f(z), await f(otro)]).toEqual([true, false]);
    const off = await llamar(app, SQL.bandera, [a.sesion, z, false]);
    expect(off.ok && off.rows[0].habilitada).toBe(false);
    expect(await f(z)).toBe(false);
  });

  it("sin alta de super-admin, con factor pendiente, sin factor (0112, H-T23-3) o con una sesion inexistente: 42501 y no cambia", async () => {
    const z = (await ec.estudio()).id;
    const miembro = await ep.ea.cuenta();
    const sesionMiembro = await ep.ea.esc.sesion(miembro.id, null);
    const a = await administradorVerificado();
    await admin.query(
      "update auth.sesion set factor = 'pendiente', expira_absoluta = now() + interval '5 minutes' where token_hash = $1",
      [a.sesion],
    );
    const sinFactor = await ep.administrador();
    for (const token of [sesionMiembro, a.sesion, sinFactor.sesion, randomBytes(32)]) {
      const r = await llamar(app, SQL.bandera, [token, z, true]);
      expect(r.ok ? "ok" : r.code).toBe("42501");
    }
    expect((await admin.query("select escritura_sire as v from tenant where id = $1", [z])).rows[0].v).toBe(false);
  });

  it("estudio inexistente P0002; argumentos nulos 22023", async () => {
    const a = await administradorVerificado();
    const sinEstudio = await llamar(app, SQL.bandera, [a.sesion, randomUUID(), true]);
    expect(sinEstudio.ok ? "ok" : sinEstudio.code).toBe("P0002");
    const z = (await ec.estudio()).id;
    for (const args of [[a.sesion, null, true], [a.sesion, z, null]]) {
      const r = await llamar(app, SQL.bandera, args);
      expect(r.ok ? "ok" : r.code).toBe("22023");
    }
  });

  it("con la bandera apagada, preparar da CA409 escritura_apagada; encenderla solo en un estudio no abre el de al lado (R-4)", async () => {
    const z = (await ec.estudio()).id;
    const uz = await ec.usuarioDe(z);
    const lz = await ec.listo(z, uz);
    const apagada = await preparar(lz, { tenant: z, user: uz });
    expect(veredicto(apagada)).toBe("CA409:escritura_apagada");
    await ec.bandera(X, true);
    expect(veredicto(await preparar(lz, { tenant: z, user: uz }))).toBe("CA409:escritura_apagada");
    await ec.bandera(z, true);
    expect(veredicto(await preparar(lz, { tenant: z, user: uz }))).toBe("ok");
  });
});

// =================================================================================================
describe("0106 · preparar: la confirmacion de la primera confirmacion (R-1, R-5; CA-2)", () => {
  it("version vigente y oficial, periodo generado, escritura encendida: crea una confirmacion ligada al usuario, la version y su SHA-256", async () => {
    const l = await listoX();
    const r = await preparar(l);
    expect(veredicto(r)).toBe("ok");
    const id = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
    const f = await ec.confirmacion(id);
    expect(f).toMatchObject({
      tenant_id: X,
      cliente_id: l.c.id,
      periodo: l.archivo.periodo,
      libro: "compras",
      operacion: "reemplazar",
      archivo_id: l.archivo.id,
      usuario_id: ux,
      usada_en: null,
      envio_id: null,
    });
    expect(Buffer.from(f!.sha256_zip).equals(l.archivo.sha256Zip)).toBe(true);
    const seg = await admin.query(
      "select extract(epoch from (expira_en - creada_en))::int as s, expira_en > now() as vigente from envio_confirmacion where id = $1",
      [id],
    );
    expect(seg.rows[0].s).toBe(300);
    expect(seg.rows[0].vigente).toBe(true);
    expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(0);
  });

  it("una version de ventas se prepara igual", async () => {
    const l = await listoX("ventas");
    expect(veredicto(await preparar(l))).toBe("ok");
  });

  it("version provisional -> CA409 formato_no_oficial", async () => {
    await ec.bandera(X, true);
    const l = await ec.listo(X, ux, { provisional: true });
    expect(veredicto(await preparar(l))).toBe("CA409:formato_no_oficial");
  });

  it("version que ya no es la ultima -> CA409 version_no_vigente", async () => {
    const l = await listoX();
    await ec.otraVersion(X, l, 2);
    expect(veredicto(await preparar(l))).toBe("CA409:version_no_vigente");
  });

  it.each(["abierto", "revisado", "enviado"] as const)("periodo %s (no generado) -> CA409 periodo_no_generado", async (estado) => {
    const l = await listoX();
    await ec.periodoDe("compras", X, l.c, l.archivo.periodo, estado as never, estado === "abierto" ? null : ux);
    expect(veredicto(await preparar(l))).toBe("CA409:periodo_no_generado");
  });

  it("ya hay un envio en curso del (cliente, periodo, libro) -> CA409 envio_en_curso (R-2)", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, {
      operacion: "reemplazar",
      archivoId: l.archivo.id,
      estado: "en_proceso",
      numTicket: TICKET,
    });
    expect(veredicto(await preparar(l))).toBe("CA409:envio_en_curso");
  });

  it.each(EN_CURSO)("P-11: un envio %s (los 6 no finales) -> CA409 envio_en_curso, un `incierto` sin verificar incluido", async (estado) => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado, numTicket: ticketDe(estado) });
    expect(veredicto(await preparar(l))).toBe("CA409:envio_en_curso");
  });

  it("D-4: un `incierto` ya verificado sin coincidencia no cuenta como envio_en_curso: se puede preparar el reenvio", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "incierto", sinCoincidenciaEn: new Date() });
    expect(veredicto(await preparar(l))).toBe("ok");
  });

  it("un envio `requiere_no_domiciliados` (final) no bloquea preparar uno nuevo (P-11)", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "requiere_no_domiciliados" });
    expect(veredicto(await preparar(l))).toBe("ok");
  });

  it("un envio final no impide preparar uno nuevo", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "con_errores", numTicket: TICKET });
    expect(veredicto(await preparar(l))).toBe("ok");
  });

  // U-1 (D-17): con el periodo `enviado` solo se puede registrar el preliminar; reemplazar y aceptar piden `generado`.
  describe("U-1 · periodo `enviado` (SUNAT ya tiene esa version)", () => {
    it.each(["reemplazar", "aceptar"] as const)("`%s` con el periodo `enviado` -> CA409 periodo_no_generado (para enviar otra vez se reabre y se regenera)", async (operacion) => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "enviado" as never, ux);
      expect(veredicto(await preparar(l, { operacion }))).toBe("CA409:periodo_no_generado");
    });

    it("`preliminar` con el periodo `enviado` y el ultimo reemplazo `sin_errores` de la version vigente si se puede preparar (D-17)", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "enviado" as never, ux);
      expect(veredicto(await preparar(l, { operacion: "preliminar" }))).toBe("ok");
    });

    it.each(["abierto", "revisado"] as const)("`preliminar` con el periodo %s -> CA409 periodo_no_generado", async (estado) => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      await ec.periodoDe("compras", X, l.c, l.archivo.periodo, estado as never, estado === "abierto" ? null : ux);
      expect(veredicto(await preparar(l, { operacion: "preliminar" }))).toBe("CA409:periodo_no_generado");
    });
  });

  // U-2: `requiere_no_domiciliados` es final y el contador lo resuelve en el portal; luego repite SOLO «Registrar preliminar».
  describe("U-2 · repetir «Registrar preliminar» tras `requiere_no_domiciliados`", () => {
    it.each(["generado", "enviado"] as const)(
      "con el periodo %s: preparar y confirmar otro preliminar crean un `pendiente` nuevo; el final anterior queda como estaba",
      async (periodo) => {
        const l = await listoX();
        await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
        if (periodo === "enviado") await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "enviado" as never, ux);
        const previo = await ec.envio(X, l.c, ux, { operacion: "preliminar", archivoId: l.archivo.id, estado: "requiere_no_domiciliados" });

        const cid = await confirmable(l, { operacion: "preliminar" });
        const r = await confirmarOk(cid, l);
        expect(veredicto(r)).toBe("ok");
        const nuevo = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
        expect(await ec.filaEnvio(nuevo)).toMatchObject({ operacion: "preliminar", estado: "pendiente", cliente_id: l.c.id, periodo: l.archivo.periodo, libro: "compras" });
        expect((await ec.filaEnvio(previo))?.estado).toBe("requiere_no_domiciliados");
        expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe(periodo);
      },
    );

    it("se puede repetir las veces que haga falta: cada `requiere_no_domiciliados` libera el lugar para el siguiente", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      for (let i = 0; i < 2; i++) {
        const r = await confirmarOk(await confirmable(l, { operacion: "preliminar" }), l);
        expect(veredicto(r), `intento ${i + 1}`).toBe("ok");
        const id = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
        expect(veredicto(await transicionar(id, "subiendo"))).toBe("ok");
        expect(veredicto(await transicionar(id, "requiere_no_domiciliados"))).toBe("ok");
        expect((await ec.filaEnvio(id))?.estado).toBe("requiere_no_domiciliados");
      }
    });

    it("mientras el preliminar anterior siga en curso (p. ej. `incierto` sin verificar) no se puede preparar otro: envio_en_curso", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      await ec.envio(X, l.c, ux, { operacion: "preliminar", archivoId: l.archivo.id, estado: "incierto" });
      expect(veredicto(await preparar(l, { operacion: "preliminar" }))).toBe("CA409:envio_en_curso");
    });

    it("el `requiere_no_domiciliados` no cuenta como el ultimo reemplazo/aceptar de D-17: si el ultimo de esos no fue `sin_errores` -> sin_ticket_sin_errores", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "con_errores", numTicket: TICKET });
      await ec.envio(X, l.c, ux, { operacion: "preliminar", archivoId: l.archivo.id, estado: "requiere_no_domiciliados" });
      expect(veredicto(await preparar(l, { operacion: "preliminar" }))).toBe("CA409:sin_ticket_sin_errores");
    });
  });

  it("cliente de otro estudio o inexistente -> P0002; archivado -> 55000", async () => {
    await ec.bandera(X, true);
    await ec.bandera(Y, true);
    const ajeno = await ec.listo(Y, uy);
    expect(veredicto(await preparar(ajeno))).toBe("P0002");
    const fantasma = { ...ajeno, c: { ...ajeno.c, id: randomUUID() } } as Listo;
    expect(veredicto(await preparar(fantasma))).toBe("P0002");
    const l = await listoX();
    await admin.query("update cliente set archivado_at = now() where id = $1", [l.c.id]);
    expect(veredicto(await preparar(l))).toBe("55000");
  });

  it("sin usuario, usuario de otro estudio o miembro desactivado -> 42501; el worker no tiene EXECUTE", async () => {
    const l = await listoX();
    expect(veredicto(await preparar(l, { user: undefined }))).toBe("42501");
    expect(veredicto(await preparar(l, { user: uy }))).toBe("42501");
    const baja = (await ec.miembro(X, "contador", { desactivada: true })).id;
    expect(veredicto(await preparar(l, { user: baja }))).toBe("42501");
    expect(veredicto(await preparar(l, { db: worker }))).toBe("42501");
  });

  it("entradas invalidas -> 22023: libro, operacion, periodo y archivo ausente", async () => {
    const l = await listoX();
    const llamarCon = (p: unknown[]) => correr(backend, { tenantId: X, userId: ux }, SQL.preparar, p);
    const base = [l.c.id, l.archivo.periodo, "compras", "reemplazar", l.archivo.id];
    for (const [i, v] of [[2, "otros"], [3, "borrar"], [1, "2026-1"], [4, null]] as [number, unknown][]) {
      const p = [...base];
      p[i] = v;
      expect(veredicto(await llamarCon(p)), `argumento ${i}`).toBe("22023");
    }
  });
});

// =================================================================================================
describe("0106 · confirmar: de un solo uso, ligada a usuario, version y SHA-256 (R-5; CA-1, CA-2)", () => {
  it("crea el envio `pendiente` con los datos de la version y consume la confirmacion", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    const r = await confirmarOk(cid, l);
    expect(veredicto(r)).toBe("ok");
    const id = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
    const e = await ec.filaEnvio(id);
    expect(e).toMatchObject({
      tenant_id: X,
      cliente_id: l.c.id,
      periodo: l.archivo.periodo,
      libro: "compras",
      operacion: "reemplazar",
      archivo_id: l.archivo.id,
      nom_archivo: l.archivo.nombreZip,
      estado: "pendiente",
      num_ticket: null,
      creado_por: ux,
    });
    expect(Buffer.from(e!.sha256_zip).equals(l.archivo.sha256Zip)).toBe(true);
    const c = await ec.confirmacion(cid);
    expect(c?.usada_en).not.toBeNull();
    expect(c?.envio_id).toBe(id);
  });

  it("reusar la confirmacion (doble clic) -> CA409 confirmacion_usada y un solo envio", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    expect(veredicto(await confirmarOk(cid, l))).toBe("ok");
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:confirmacion_usada");
    expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(1);
  });

  it("SHA-256 distinto o periodo escrito distinto -> CA422 y la confirmacion NO se consume", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    expect(veredicto(await confirmar(cid, Buffer.alloc(32, 9), l.archivo.periodo))).toBe("CA422:sha256_distinto");
    expect(veredicto(await confirmar(cid, l.archivo.sha256Zip, "202609"))).toBe("CA422:periodo_escrito_distinto");
    expect((await ec.confirmacion(cid))?.usada_en).toBeNull();
    expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(0);
    expect(veredicto(await confirmarOk(cid, l))).toBe("ok");
  });

  it("confirmacion vencida (5 min) -> CA409 confirmacion_vencida", async () => {
    const l = await listoX();
    const cid = await ec.confirmacionVencida(X, l);
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:confirmacion_vencida");
  });

  it("confirmacion de otro usuario del mismo estudio -> CA409 confirmacion_ajena; de otro estudio o inexistente -> P0002", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    expect(veredicto(await confirmarOk(cid, l, { user: ux2 }))).toBe("CA409:confirmacion_ajena");
    await ec.bandera(Y, true);
    expect(veredicto(await confirmarOk(cid, l, { tenant: Y, user: uy }))).toBe("P0002");
    expect(veredicto(await confirmarOk(randomUUID(), l))).toBe("P0002");
    expect((await ec.confirmacion(cid))?.usada_en).toBeNull();
  });

  it("sin usuario, usuario de otro estudio o rol equivocado -> 42501", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    expect(veredicto(await confirmarOk(cid, l, { user: undefined }))).toBe("42501");
    expect(veredicto(await confirmarOk(cid, l, { user: uy }))).toBe("42501");
    const w = await correr(worker, { tenantId: X }, SQL.confirmar, [cid, l.archivo.sha256Zip, l.archivo.periodo]);
    expect(veredicto(w)).toBe("42501");
  });

  it("el interruptor se apago despues de preparar -> CA409 escritura_apagada (se mira de nuevo, R-4)", async () => {
    const z = (await ec.estudio()).id;
    const uz = await ec.usuarioDe(z);
    await ec.bandera(z, true);
    const l = await ec.listo(z, uz);
    const cid = await confirmable(l, { tenant: z, user: uz });
    await ec.bandera(z, false);
    expect(veredicto(await confirmarOk(cid, l, { tenant: z, user: uz }))).toBe("CA409:escritura_apagada");
  });

  it("aparecio una version nueva despues de preparar -> CA409 version_no_vigente", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    await ec.otraVersion(X, l, 2);
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:version_no_vigente");
  });

  it("el periodo se reabrio despues de preparar -> CA409 periodo_no_generado", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "abierto", null);
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:periodo_no_generado");
  });

  it("otra confirmacion ya creo un envio en curso -> CA409 envio_en_curso (R-2)", async () => {
    const l = await listoX();
    const c1 = await confirmable(l);
    const c2 = await confirmable(l);
    expect(veredicto(await confirmarOk(c1, l))).toBe("ok");
    expect(veredicto(await confirmarOk(c2, l))).toBe("CA409:envio_en_curso");
    expect((await ec.confirmacion(c2))?.usada_en).toBeNull();
  });

  it.each(EN_CURSO)("P-11: un envio %s aparecio despues de preparar -> CA409 envio_en_curso y la confirmacion NO se consume", async (estado) => {
    const l = await listoX();
    const cid = await confirmable(l);
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado, numTicket: ticketDe(estado) });
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:envio_en_curso");
    expect((await ec.confirmacion(cid))?.usada_en).toBeNull();
    expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(1);
  });

  it("los errores no revelan RUC, SHA-256 ni ids (mensajes fijos)", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    const casos = [
      await confirmar(cid, Buffer.alloc(32, 9), l.archivo.periodo),
      await confirmar(randomUUID(), l.archivo.sha256Zip, l.archivo.periodo),
      await confirmar(cid, l.archivo.sha256Zip, l.archivo.periodo, { user: uy }),
      await preparar({ ...l, c: { ...l.c, id: randomUUID() } } as Listo),
    ];
    for (const r of casos) {
      expect(r.ok).toBe(false);
      const m = r.ok ? "" : r.message;
      expect(m).not.toContain(l.c.ruc);
      expect(m).not.toContain(l.archivo.sha256Zip.toString("hex"));
      expect(m).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
      expect(m).not.toContain(l.archivo.nombreZip);
    }
  });
});

// =================================================================================================
describe("0106 · transicionar: la unica via de los estados (R-3, R-6, R-8; D-3)", () => {
  const PERMITIDAS: [EstadoEnvio, EstadoEnvio][] = [
    ["pendiente", "subiendo"],
    ["pendiente", "cancelado"],
    ["subiendo", "en_proceso"],
    ["subiendo", "incierto"],
    ["subiendo", "rechazado"],
    ["en_proceso", "en_proceso"],
    ["en_proceso", "con_errores"],
    ["en_proceso", "sin_errores"],
    ["en_proceso", "estado_desconocido"],
    ["en_proceso", "sin_respuesta"],
    ["incierto", "en_proceso"],
    ["incierto", "incierto"], // D-4: sin ticket = verificado sin coincidencia
    ["estado_desconocido", "estado_desconocido"],
    ["estado_desconocido", "en_proceso"],
    ["estado_desconocido", "con_errores"],
    ["estado_desconocido", "sin_errores"],
    ["estado_desconocido", "sin_respuesta"],
    ["sin_respuesta", "en_proceso"],
    ["sin_respuesta", "con_errores"],
    ["sin_respuesta", "sin_errores"],
    ["sin_respuesta", "estado_desconocido"],
    // subiendo -> requiere_no_domiciliados (solo `preliminar`): ver el caso aparte, que siembra la operacion.
  ];
  const PROHIBIDAS: [EstadoEnvio, EstadoEnvio][] = [
    ["pendiente", "en_proceso"],
    ["pendiente", "con_errores"],
    ["pendiente", "sin_errores"],
    ["pendiente", "rechazado"],
    ["pendiente", "incierto"],
    ["subiendo", "pendiente"],
    ["subiendo", "subiendo"], // R-3: la subida no se marca dos veces
    ["subiendo", "cancelado"], // ya pudo salir la primera peticion
    ["subiendo", "con_errores"],
    ["subiendo", "sin_errores"],
    ["en_proceso", "pendiente"],
    ["en_proceso", "subiendo"],
    ["en_proceso", "rechazado"],
    ["en_proceso", "incierto"],
    ["en_proceso", "cancelado"],
    // D-3 / P-11: un `incierto` solo sale con ticket (en_proceso) o se queda (incierto); nunca por estas vias.
    ["incierto", "cancelado"], // lo cancela `confirmar` del reenvio, no `transicionar`
    ["incierto", "subiendo"],
    ["incierto", "pendiente"],
    ["incierto", "sin_errores"],
    ["incierto", "con_errores"],
    ["incierto", "rechazado"],
    // `sin_respuesta` solo sale por la consulta del ticket.
    ["sin_respuesta", "incierto"],
    ["sin_respuesta", "cancelado"],
    ["sin_respuesta", "subiendo"],
    // Los 5 finales (con `requiere_no_domiciliados`) no salen a ningun lado.
    ...(["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const).flatMap((f) =>
      (["pendiente", "subiendo", "en_proceso", "cancelado", "sin_errores", "requiere_no_domiciliados"] as const).map(
        (h) => [f, h] as [EstadoEnvio, EstadoEnvio],
      ),
    ),
  ];

  function argumentosDe(desde: EstadoEnvio, hacia: EstadoEnvio) {
    switch (hacia) {
      case "en_proceso":
        // Quien ya tiene ticket (en_proceso, sin_respuesta, estado_desconocido) lo conserva; los demas traen uno valido (el de la subida o
        // el de la coincidencia), asi una prohibida falla por la transicion y no por el argumento.
        return { cod: "01", ticket: ["en_proceso", "estado_desconocido", "sin_respuesta"].includes(desde) ? null : TICKET, proxima: ENMEDIO() };
      case "con_errores":
        return { cod: "03", errores: ERRORES_2 };
      case "rechazado":
        return { errores: ERRORES_2 };
      case "sin_errores":
        return { cod: "04" };
      case "estado_desconocido":
        return { cod: "99" };
      default:
        return {};
    }
  }

  async function sembrar(estado: EstadoEnvio, operacion: "aceptar" | "preliminar" = "aceptar") {
    const c = await ec.cliente(X);
    // `incierto` sin ticket: la subida se corto antes de que SUNAT contestara (plan D-3).
    const id = await ec.envio(X, c, ux, { estado, operacion, numTicket: ticketDe(estado) });
    return { id, c };
  }

  it.each(PERMITIDAS)("permitida: %s -> %s", async (desde, hacia) => {
    const { id } = await sembrar(desde);
    const r = await transicionar(id, hacia, argumentosDe(desde, hacia));
    expect(veredicto(r)).toBe("ok");
    expect(r.ok && r.rows[0].estado).toBe(hacia);
    expect((await ec.filaEnvio(id))?.estado).toBe(hacia);
  });

  it.each(PROHIBIDAS)("prohibida: %s -> %s (CA409 transicion_invalida, nada cambia)", async (desde, hacia) => {
    const { id } = await sembrar(desde);
    const antes = await ec.filaEnvio(id);
    const r = await transicionar(id, hacia, argumentosDe(desde, hacia));
    expect(veredicto(r)).toBe("CA409:transicion_invalida");
    expect(await ec.filaEnvio(id)).toEqual(antes);
    expect(await ec.errores(id)).toEqual([]);
  });

  it("D-3: subiendo -> requiere_no_domiciliados solo con la operacion `preliminar` (queda final y sin ticket)", async () => {
    const { id } = await sembrar("subiendo", "preliminar");
    expect(veredicto(await transicionar(id, "requiere_no_domiciliados"))).toBe("ok");
    expect(await ec.filaEnvio(id)).toMatchObject({ estado: "requiere_no_domiciliados", num_ticket: null });
  });

  it("D-3: subiendo -> requiere_no_domiciliados con la operacion `reemplazar` o `aceptar` -> CA409 transicion_invalida y no cambia nada", async () => {
    const l = await listoX();
    const reemplazar = await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "subiendo" });
    const aceptar = (await sembrar("subiendo", "aceptar")).id;
    for (const id of [reemplazar, aceptar]) {
      const antes = await ec.filaEnvio(id);
      expect(veredicto(await transicionar(id, "requiere_no_domiciliados"))).toBe("CA409:transicion_invalida");
      expect(await ec.filaEnvio(id)).toEqual(antes);
    }
  });

  it("D-4: incierto -> incierto sin ticket fija sin_coincidencia_en = now(), conserva el estado y no inventa ticket; repetirlo sigue bien", async () => {
    const { id } = await sembrar("incierto");
    expect((await ec.filaEnvio(id))?.sin_coincidencia_en, "un incierto nuevo no esta verificado").toBeNull();
    const antes = Date.now();
    expect(veredicto(await transicionar(id, "incierto"))).toBe("ok");
    const e = await ec.filaEnvio(id);
    expect(e).toMatchObject({ estado: "incierto", num_ticket: null });
    expect(e?.sin_coincidencia_en).not.toBeNull();
    expect(Math.abs(new Date(e!.sin_coincidencia_en).getTime() - antes)).toBeLessThan(60_000);
    expect(veredicto(await transicionar(id, "incierto"))).toBe("ok");
    expect((await ec.filaEnvio(id))?.sin_coincidencia_en).not.toBeNull();
  });

  it("D-4: la marca de sin_coincidencia_en es solo de ese envio (otro incierto del mismo estudio sigue sin verificar)", async () => {
    const a = await sembrar("incierto");
    const b = await sembrar("incierto");
    expect(veredicto(await transicionar(a.id, "incierto"))).toBe("ok");
    expect((await ec.filaEnvio(b.id))?.sin_coincidencia_en).toBeNull();
  });

  it("D-3: incierto -> en_proceso sin ticket -> 22023 (una coincidencia trae su ticket) y el incierto no cambia", async () => {
    const { id } = await sembrar("incierto");
    expect(veredicto(await transicionar(id, "en_proceso", { cod: "01", proxima: ENMEDIO() }))).toBe("22023");
    expect(await ec.filaEnvio(id)).toMatchObject({ estado: "incierto", num_ticket: null });
  });

  it("D-3: sin_respuesta y estado_desconocido conservan el ticket al salir; con_errores guarda los errores", async () => {
    const a = await sembrar("sin_respuesta");
    expect(veredicto(await transicionar(a.id, "con_errores", { cod: "03", errores: ERRORES_2 }))).toBe("ok");
    expect(await ec.filaEnvio(a.id)).toMatchObject({ estado: "con_errores", num_ticket: TICKET });
    expect(await ec.errores(a.id)).toHaveLength(2);
    const b = await sembrar("estado_desconocido");
    expect(veredicto(await transicionar(b.id, "en_proceso", { cod: "02", proxima: ENMEDIO() }))).toBe("ok");
    expect(await ec.filaEnvio(b.id)).toMatchObject({ estado: "en_proceso", num_ticket: TICKET, cod_estado_sunat: "02" });
  });

  it("subiendo -> en_proceso guarda ticket, codigo y proxima consulta; sigue en_proceso con el ticket de antes", async () => {
    const { id } = await sembrar("subiendo");
    const proxima = new Date(Date.now() + 15_000).toISOString();
    expect(veredicto(await transicionar(id, "en_proceso", { cod: "01", ticket: TICKET, proxima }))).toBe("ok");
    const e = await ec.filaEnvio(id);
    expect(e).toMatchObject({ estado: "en_proceso", num_ticket: TICKET, cod_estado_sunat: "01" });
    expect(new Date(e!.proxima_consulta).toISOString()).toBe(proxima);
    expect(veredicto(await transicionar(id, "en_proceso", { cod: "02", proxima: ENMEDIO() }))).toBe("ok");
    expect(await ec.filaEnvio(id)).toMatchObject({ num_ticket: TICKET, cod_estado_sunat: "02" });
  });

  it("subiendo -> en_proceso sin ticket -> 22023", async () => {
    const { id } = await sembrar("subiendo");
    expect(veredicto(await transicionar(id, "en_proceso", { cod: "01" }))).toBe("22023");
    expect((await ec.filaEnvio(id))?.estado).toBe("subiendo");
  });

  it.each([["con salto de linea", "2026\n1000"], ["de 65 caracteres", "1".repeat(65)], ["vacio", ""], ["con markup", "<b>1</b>"]])(
    "ticket %s -> 22023 y no cambia nada",
    async (_n, ticket) => {
      const { id } = await sembrar("subiendo");
      expect(veredicto(await transicionar(id, "en_proceso", { cod: "01", ticket, proxima: ENMEDIO() }))).toBe("22023");
      expect(await ec.filaEnvio(id)).toMatchObject({ estado: "subiendo", num_ticket: null });
    },
  );

  it.each([["inventado", "terminado"], ["nulo", null]])("destino %s -> 22023", async (_n, hacia) => {
    const { id } = await sembrar("pendiente");
    expect(veredicto(await transicionar(id, hacia))).toBe("22023");
    expect((await ec.filaEnvio(id))?.estado).toBe("pendiente");
  });

  it("rechazado y con_errores guardan la lista de errores (cod, mensaje, linea) y nada mas", async () => {
    const a = await sembrar("subiendo");
    expect(veredicto(await transicionar(a.id, "rechazado", { errores: ERRORES_2 }))).toBe("ok");
    expect(await ec.errores(a.id)).toEqual([
      { cod: "1024", mensaje: "El archivo fue previamente enviado", linea: 3 },
      { cod: "1044", mensaje: "El nombre del archivo no es valido", linea: null },
    ]);
    const b = await sembrar("en_proceso");
    expect(veredicto(await transicionar(b.id, "con_errores", { cod: "03", errores: ERRORES_2 }))).toBe("ok");
    expect(await ec.errores(b.id)).toHaveLength(2);
    expect((await ec.filaEnvio(b.id))?.proxima_consulta).toBeNull();
  });

  it("hasta 200 errores; con 201, mensaje vacio o de 501, sin cod o que no sea arreglo: 22023 y no cambia nada", async () => {
    const e = (n: number) => Array.from({ length: n }, (_, i) => ({ cod: "1024", mensaje: `Fila ${i}` }));
    const ok = await sembrar("subiendo");
    expect(veredicto(await transicionar(ok.id, "rechazado", { errores: e(200) }))).toBe("ok");
    expect(await ec.errores(ok.id)).toHaveLength(200);
    for (const malo of [e(201), [{ cod: "1", mensaje: "" }], [{ cod: "1", mensaje: "x".repeat(501) }], [{ mensaje: "sin cod" }], { cod: "1", mensaje: "x" }]) {
      const s = await sembrar("subiendo");
      expect(veredicto(await transicionar(s.id, "rechazado", { errores: malo })), JSON.stringify(malo).slice(0, 40)).toBe("22023");
      expect((await ec.filaEnvio(s.id))?.estado).toBe("subiendo");
      expect(await ec.errores(s.id)).toEqual([]);
    }
  });

  it("solo el worker con estudio: el backend no tiene EXECUTE (42501), el worker sin estudio tampoco entra", async () => {
    const { id } = await sembrar("pendiente");
    const p = [id, "subiendo", null, null, null, null];
    expect(veredicto(await correr(backend, { tenantId: X, userId: ux }, SQL.transicionar, p))).toBe("42501");
    const sinEstudio = await llamar(admin, SQL.transicionar, p, "contapp_worker");
    expect(sinEstudio.ok ? "ok" : sinEstudio.code).toBe("42501");
    expect((await ec.filaEnvio(id))?.estado).toBe("pendiente");
  });

  it("envio de otro estudio (o inexistente) -> P0002 y no cambia", async () => {
    const { id } = await sembrar("pendiente");
    expect(veredicto(await transicionar(id, "subiendo", { tenant: Y }))).toBe("P0002");
    expect(veredicto(await transicionar(randomUUID(), "subiendo"))).toBe("P0002");
    expect((await ec.filaEnvio(id))?.estado).toBe("pendiente");
  });

  it("CA-1 en BD: preparar -> confirmar -> subiendo -> en_proceso con ticket -> sin_errores", async () => {
    const l = await listoX();
    const id = await envioDe(l);
    expect((await ec.filaEnvio(id))?.estado).toBe("pendiente");
    expect(veredicto(await transicionar(id, "subiendo"))).toBe("ok");
    expect(veredicto(await transicionar(id, "en_proceso", { cod: "01", ticket: TICKET, proxima: ENMEDIO() }))).toBe("ok");
    expect(await ec.filaEnvio(id)).toMatchObject({ estado: "en_proceso", num_ticket: TICKET });
    expect(veredicto(await transicionar(id, "sin_errores", { cod: "04" }))).toBe("ok");
    expect((await ec.filaEnvio(id))?.estado).toBe("sin_errores");
  });
});

// =================================================================================================
describe("0106 · periodo `enviado` (P-10) y R-7 en BD", () => {
  it.each(["compras", "ventas"] as const)("%s: el CHECK del periodo admite `enviado`", async (libro) => {
    const l = await listoX(libro);
    await ec.periodoDe(libro, X, l.c, l.archivo.periodo, "enviado" as never, ux);
    expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("enviado");
  });

  it.each(["compras", "ventas"] as const)("%s: sin_errores de un reemplazo deja el periodo del libro en `enviado` (misma transaccion)", async (libro) => {
    const l = await listoX(libro);
    const id = await envioDe(l);
    for (const [hacia, args] of [
      ["subiendo", {}],
      ["en_proceso", { cod: "01", ticket: TICKET, proxima: ENMEDIO() }],
    ] as const)
      expect(veredicto(await transicionar(id, hacia, args))).toBe("ok");
    expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("generado");
    expect(veredicto(await transicionar(id, "sin_errores", { cod: "04" }))).toBe("ok");
    expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("enviado");
    // El otro libro del mismo cliente y periodo no se toca.
    const otro: Libro = libro === "compras" ? "ventas" : "compras";
    expect(await ec.estadoPeriodoDe(otro, X, l.c.id, l.archivo.periodo)).toBeNull();
  });

  // U-5: el `sin_errores` de aceptar propuesta tambien deja el periodo `enviado` (P-10: «con ticket sin errores»).
  it.each(["compras", "ventas"] as const)("U-5 %s: sin_errores de `aceptar` deja el periodo del libro en `enviado` (misma transaccion)", async (libro) => {
    const l = await listoX(libro);
    const id = await ec.envio(X, l.c, ux, { operacion: "aceptar", libro, archivoId: l.archivo.id, estado: "en_proceso", numTicket: TICKET });
    expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("generado");
    expect(veredicto(await transicionar(id, "sin_errores", { cod: "04" }))).toBe("ok");
    expect((await ec.filaEnvio(id))?.estado).toBe("sin_errores");
    expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("enviado");
    const otro: Libro = libro === "compras" ? "ventas" : "compras";
    expect(await ec.estadoPeriodoDe(otro, X, l.c.id, l.archivo.periodo)).toBeNull();
  });

  it.each([
    ["con_errores", "en_proceso", { cod: "03", errores: ERRORES_2 }],
    ["rechazado", "subiendo", { errores: ERRORES_2 }],
    ["cancelado", "pendiente", {}],
  ] as const)("U-5: %s de `aceptar` deja el periodo en `generado`", async (hacia, desde, args) => {
    const l = await listoX();
    const id = await ec.envio(X, l.c, ux, { operacion: "aceptar", archivoId: l.archivo.id, estado: desde, numTicket: desde === "en_proceso" ? TICKET : null });
    expect(veredicto(await transicionar(id, hacia, args))).toBe("ok");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("generado");
  });

  it.each(["generado", "enviado"] as const)("U-5: sin_errores de `preliminar` no cambia el periodo (queda `%s`)", async (periodo) => {
    const l = await listoX();
    if (periodo === "enviado") await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "enviado" as never, ux);
    const id = await ec.envio(X, l.c, ux, { operacion: "preliminar", archivoId: l.archivo.id, estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await transicionar(id, "sin_errores", { cod: "04" }))).toBe("ok");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe(periodo);
  });

  it.each([
    ["con_errores", "en_proceso", { cod: "03", errores: ERRORES_2 }],
    ["rechazado", "subiendo", { errores: ERRORES_2 }],
    ["cancelado", "pendiente", {}],
  ] as const)("%s deja el periodo en `generado`", async (hacia, desde, args) => {
    const l = await listoX();
    const id = await ec.envio(X, l.c, ux, {
      operacion: "reemplazar",
      archivoId: l.archivo.id,
      estado: desde,
      numTicket: desde === "en_proceso" ? TICKET : null,
    });
    expect(veredicto(await transicionar(id, hacia, args))).toBe("ok");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("generado");
  });

  it("el worker no puede escribir `enviado` directo en el periodo (periodo_worker_acotado, 42501)", async () => {
    const l = await listoX();
    const r = await correr(
      worker,
      { tenantId: X },
      "update compra_periodo set estado = 'enviado' where cliente_id = $1 and periodo = $2",
      [l.c.id, l.archivo.periodo],
    );
    expect(veredicto(r)).toBe("42501");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("generado");
  });

  it.each([["compras", "abierto"], ["compras", "revisado"], ["ventas", "abierto"], ["ventas", "revisado"]] as const)(
    "R-7 (%s -> %s): con un envio en curso, reabrir el periodo -> CA409 envio_en_curso",
    async (libro, hacia) => {
      const l = await listoX(libro);
      await envioDe(l);
      const r = await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR(libro, hacia), [l.c.id, l.archivo.periodo, ux]);
      expect(veredicto(r)).toBe("CA409:envio_en_curso");
      expect(await ec.estadoPeriodoDe(libro, X, l.c.id, l.archivo.periodo)).toBe("generado");
    },
  );

  it.each(EN_CURSO)("R-7 (P-11): con un envio %s (los 6 no finales), reabrir el periodo -> CA409 envio_en_curso", async (estado) => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado, numTicket: ticketDe(estado) });
    for (const hacia of ["abierto", "revisado"]) {
      const r = await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras", hacia), [l.c.id, l.archivo.periodo, ux]);
      expect(veredicto(r), hacia).toBe("CA409:envio_en_curso");
    }
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("generado");
  });

  it("R-7 (D-4): un `incierto` ya verificado sin coincidencia sigue bloqueando reabrir (solo `confirmar` del reenvio lo suelta)", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "incierto", sinCoincidenciaEn: new Date() });
    const r = await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [l.c.id, l.archivo.periodo, ux]);
    expect(veredicto(r)).toBe("CA409:envio_en_curso");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("generado");
  });

  it("R-7 (P-11): un envio `requiere_no_domiciliados` (final) no bloquea reabrir", async () => {
    const l = await listoX();
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "requiere_no_domiciliados" });
    const r = await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [l.c.id, l.archivo.periodo, ux]);
    expect(veredicto(r)).toBe("ok");
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo)).toBe("abierto");
  });

  it("R-7: sin envio en curso (ninguno, o uno final) reabrir sigue funcionando; tambien desde `enviado`", async () => {
    const sin = await listoX();
    expect(veredicto(await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [sin.c.id, sin.archivo.periodo, ux]))).toBe("ok");

    const fin = await listoX();
    await ec.envio(X, fin.c, ux, { operacion: "reemplazar", archivoId: fin.archivo.id, estado: "con_errores", numTicket: TICKET });
    expect(veredicto(await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [fin.c.id, fin.archivo.periodo, ux]))).toBe("ok");

    const env = await listoX();
    await ec.periodoDe("compras", X, env.c, env.archivo.periodo, "enviado" as never, ux);
    await ec.envio(X, env.c, ux, { operacion: "reemplazar", archivoId: env.archivo.id, estado: "sin_errores", numTicket: TICKET });
    expect(veredicto(await correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [env.c.id, env.archivo.periodo, ux]))).toBe("ok");
    expect(await ec.estadoPeriodoDe("compras", X, env.c.id, env.archivo.periodo)).toBe("abierto");
  });

  describe("R-7: generar otra version (INSERT en archivo_generado)", () => {
    async function nuevaVersion(l: Listo): Promise<string> {
      const trabajo = await ec.trabajoArchivo(X, l.c);
      const nombre = l.archivo.nombreZip;
      const d = datosArchivo(X, l.c, ux, trabajo, {
        periodo: l.archivo.periodo,
        libro: l.archivo.libro,
        version: 2,
        provisional: false,
        formatoId: l.archivo.formatoId,
        formatoVersion: "1",
        nombreZip: nombre,
        nombreTxt: nombre.replace(/\.zip$/, ".txt"),
      });
      return veredicto(await correr(worker, { tenantId: X }, INSERTAR_ARCHIVO, valoresArchivo(d)));
    }

    it("con un envio en curso -> CA409 envio_en_curso", async () => {
      const l = await listoX();
      await envioDe(l);
      expect(await nuevaVersion(l)).toBe("CA409:envio_en_curso");
    });

    it.each(EN_CURSO)("con un envio %s (los 6 no finales) -> CA409 envio_en_curso (P-11)", async (estado) => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado, numTicket: ticketDe(estado) });
      expect(await nuevaVersion(l)).toBe("CA409:envio_en_curso");
    });

    it("con un `incierto` verificado sin coincidencia tambien -> CA409 envio_en_curso (D-4)", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "incierto", sinCoincidenciaEn: new Date() });
      expect(await nuevaVersion(l)).toBe("CA409:envio_en_curso");
    });

    it("con un envio `requiere_no_domiciliados` (final) y el periodo `generado`, la version se inserta (P-11)", async () => {
      const l = await listoX();
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "requiere_no_domiciliados" });
      expect(await nuevaVersion(l)).toBe("ok");
    });

    it("sin envio, o con uno final y el periodo `generado`, la version se inserta como hasta hoy (control)", async () => {
      const sin = await listoX();
      expect(await nuevaVersion(sin)).toBe("ok");
      const fin = await listoX();
      await ec.envio(X, fin.c, ux, { operacion: "reemplazar", archivoId: fin.archivo.id, estado: "rechazado" });
      expect(await nuevaVersion(fin)).toBe("ok");
    });

    it("con el periodo `enviado` no se genera: hay que reabrir primero (23514 del trigger de 0040)", async () => {
      const l = await listoX();
      await ec.periodoDe("compras", X, l.c, l.archivo.periodo, "enviado" as never, ux);
      await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "sin_errores", numTicket: TICKET });
      expect(await nuevaVersion(l)).toBe("23514");
    });
  });
});

// =================================================================================================
/** `incierto` de `l` ya verificado sin coincidencia, como lo deja `transicionar(incierto -> incierto)` (D-4). */
async function inciertoVerificado(l: Listo): Promise<string> {
  const id = await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "incierto" });
  expect(veredicto(await transicionar(id, "incierto")), "verificar sin coincidencia (control)").toBe("ok");
  return id;
}

/** Filas (id, estado) del cliente, de todas las operaciones y libros. */
async function enviosDe(clienteId: string): Promise<{ id: string; estado: EstadoEnvio }[]> {
  return (await admin.query("select id, estado from envio_sire where cliente_id = $1 order by creado_en, id", [clienteId])).rows;
}
const noFinalesDe = async (clienteId: string) => (await enviosDe(clienteId)).filter((f) => EN_CURSO.includes(f.estado));

describe("0106 · reenviar desde `incierto` (P-11, D-4, R-2)", () => {
  it("flujo completo: sin verificar bloquea; verificado sin coincidencia deja preparar; confirmar cancela el viejo y crea el nuevo `pendiente`", async () => {
    const l = await listoX();
    const viejo = await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "incierto" });
    expect(veredicto(await preparar(l)), "incierto sin verificar").toBe("CA409:envio_en_curso");
    expect(veredicto(await transicionar(viejo, "incierto"))).toBe("ok");
    const cid = await confirmable(l);
    const r = await confirmarOk(cid, l);
    expect(veredicto(r)).toBe("ok");
    const nuevo = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
    expect(nuevo).not.toBe(viejo);
    expect((await ec.filaEnvio(viejo))?.estado).toBe("cancelado");
    expect(await ec.filaEnvio(nuevo)).toMatchObject({
      estado: "pendiente",
      operacion: "reemplazar",
      archivo_id: l.archivo.id,
      num_ticket: null,
      creado_por: ux,
    });
    expect(await noFinalesDe(l.c.id), "queda exactamente un no final: el nuevo").toEqual([{ id: nuevo, estado: "pendiente" }]);
    const c = await ec.confirmacion(cid);
    expect(c?.usada_en).not.toBeNull();
    expect(c?.envio_id).toBe(nuevo);
    expect(await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo), "cancelar no toca el periodo").toBe("generado");
  });

  it("solo cancela el `incierto` de su (cliente, periodo, libro): el verificado de otro cliente no se toca", async () => {
    const l = await listoX();
    const otro = await listoX("ventas");
    const ajeno = await inciertoVerificado(otro);
    const viejo = await inciertoVerificado(l);
    expect(veredicto(await confirmarOk(await confirmable(l), l))).toBe("ok");
    expect((await ec.filaEnvio(viejo))?.estado).toBe("cancelado");
    expect((await ec.filaEnvio(ajeno))?.estado).toBe("incierto");
  });

  it("si `confirmar` falla (SHA-256, periodo escrito, vencida, interruptor) el `incierto` queda igual y la confirmacion no se consume", async () => {
    const l = await listoX();
    const viejo = await inciertoVerificado(l);
    const cid = await confirmable(l);
    const antes = await ec.filaEnvio(viejo);
    expect(veredicto(await confirmar(cid, Buffer.alloc(32, 9), l.archivo.periodo))).toBe("CA422:sha256_distinto");
    expect(veredicto(await confirmar(cid, l.archivo.sha256Zip, "202609"))).toBe("CA422:periodo_escrito_distinto");
    const vencida = await ec.confirmacionVencida(X, l);
    expect(veredicto(await confirmarOk(vencida, l))).toBe("CA409:confirmacion_vencida");
    await ec.bandera(X, false);
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:escritura_apagada");
    await ec.bandera(X, true);
    expect(await ec.filaEnvio(viejo), "el incierto no cambia").toEqual(antes);
    expect((await ec.confirmacion(cid))?.usada_en, "la confirmacion sigue vigente").toBeNull();
    expect(await enviosDe(l.c.id)).toHaveLength(1);
    expect(veredicto(await confirmarOk(cid, l)), "con los datos correctos si pasa").toBe("ok");
    expect((await ec.filaEnvio(viejo))?.estado).toBe("cancelado");
  });

  it("coincidencia tardia: el `incierto` ya salio a en_proceso antes de confirmar -> CA409 envio_en_curso y la confirmacion no se consume (D-4)", async () => {
    const l = await listoX();
    const viejo = await inciertoVerificado(l);
    const cid = await confirmable(l);
    expect(veredicto(await transicionar(viejo, "en_proceso", { cod: "01", ticket: TICKET, proxima: ENMEDIO() }))).toBe("ok");
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:envio_en_curso");
    expect((await ec.confirmacion(cid))?.usada_en).toBeNull();
    expect(await enviosDe(l.c.id)).toEqual([{ id: viejo, estado: "en_proceso" }]);
  });

  it("carrera confirmar vs transicionar(incierto -> en_proceso): nunca dos no finales, ninguno, ni `cancelado` + `en_proceso`; el perdedor CA409", async () => {
    for (let i = 0; i < 8; i++) {
      const l = await listoX();
      const viejo = await inciertoVerificado(l);
      const cid = await confirmable(l);
      const [c, t] = await Promise.all([
        confirmarOk(cid, l),
        transicionar(viejo, "en_proceso", { cod: "01", ticket: TICKET, proxima: ENMEDIO() }),
      ]);
      const estados = (await enviosDe(l.c.id)).map((f) => f.estado).sort();
      expect((await noFinalesDe(l.c.id)).length, `ronda ${i}: exactamente un no final (${estados.join(",")})`).toBe(1);
      expect(estados, `ronda ${i}: nunca cancelado + en_proceso`).not.toEqual(["cancelado", "en_proceso"]);
      if (veredicto(c) === "ok") {
        expect(estados, `ronda ${i}: gano confirmar`).toEqual(["cancelado", "pendiente"]);
        expect(veredicto(t), `ronda ${i}: el perdedor`).toBe("CA409:transicion_invalida");
      } else {
        expect(veredicto(c), `ronda ${i}: gano la coincidencia`).toBe("CA409:envio_en_curso");
        expect(veredicto(t)).toBe("ok");
        expect(estados).toEqual(["en_proceso"]);
        expect((await ec.confirmacion(cid))?.usada_en, "la confirmacion perdedora no se consume").toBeNull();
      }
    }
  });

  it("dos confirmar del reenvio con confirmaciones distintas a la vez: uno gana y el otro CA409 envio_en_curso; un cancelado y un pendiente", async () => {
    for (let i = 0; i < 4; i++) {
      const l = await listoX();
      await inciertoVerificado(l);
      const [c1, c2] = [await confirmable(l), await confirmable(l)];
      const v = (await Promise.all([confirmarOk(c1, l), confirmarOk(c2, l)])).map(veredicto).sort();
      expect(v, `ronda ${i}`).toEqual(["CA409:envio_en_curso", "ok"]);
      expect((await enviosDe(l.c.id)).map((f) => f.estado).sort(), `ronda ${i}`).toEqual(["cancelado", "pendiente"]);
    }
  });
});

// =================================================================================================
describe("0106 · concurrencia (CA-8, R-5, R-7)", () => {
  it("dos confirmar del mismo (cliente, periodo, libro) con confirmaciones distintas: un envio y un CA409 (nunca 23505 ni 40P01)", async () => {
    for (let i = 0; i < 3; i++) {
      const l = await listoX();
      const [c1, c2] = [await confirmable(l), await confirmable(l)];
      const r = await Promise.all([confirmarOk(c1, l), confirmarOk(c2, l)]);
      const v = r.map(veredicto).sort();
      expect(v, `ronda ${i}`).toEqual(["CA409:envio_en_curso", "ok"]);
      expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(1);
    }
  });

  it("la misma confirmacion dos veces a la vez (doble clic): un envio y un CA409 confirmacion_usada", async () => {
    for (let i = 0; i < 3; i++) {
      const l = await listoX();
      const cid = await confirmable(l);
      const v = (await Promise.all([confirmarOk(cid, l), confirmarOk(cid, l), confirmarOk(cid, l)])).map(veredicto).sort();
      expect(v, `ronda ${i}`).toEqual(["CA409:confirmacion_usada", "CA409:confirmacion_usada", "ok"]);
      expect((await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n).toBe(1);
    }
  });

  it("confirmar y reabrir a la vez: nunca queda un envio en curso con el periodo abierto", async () => {
    for (let i = 0; i < 5; i++) {
      const l = await listoX();
      const cid = await confirmable(l);
      const [c, r] = await Promise.all([
        confirmarOk(cid, l),
        correr(backend, { tenantId: X, userId: ux }, SQL_REABRIR("compras"), [l.c.id, l.archivo.periodo, ux]),
      ]);
      const envios = (await admin.query("select count(*)::int as n from envio_sire where cliente_id = $1", [l.c.id])).rows[0].n;
      const estado = await ec.estadoPeriodoDe("compras", X, l.c.id, l.archivo.periodo);
      if (veredicto(c) === "ok") {
        expect(veredicto(r), `ronda ${i}: gano confirmar`).toBe("CA409:envio_en_curso");
        expect([envios, estado]).toEqual([1, "generado"]);
      } else {
        expect(veredicto(c), `ronda ${i}: gano reabrir`).toBe("CA409:periodo_no_generado");
        expect(veredicto(r)).toBe("ok");
        expect([envios, estado]).toEqual([0, "abierto"]);
      }
    }
  });

  it("dos transicionar iguales a la vez (pendiente -> subiendo): una gana y la otra CA409 (R-3: la subida sale una vez)", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { estado: "pendiente" });
    const v = (await Promise.all([transicionar(id, "subiendo"), transicionar(id, "subiendo")])).map(veredicto).sort();
    expect(v).toEqual(["CA409:transicion_invalida", "ok"]);
  });
});

// =================================================================================================
describe("0106 · aislamiento entre estudios (CA-12)", () => {
  it("un usuario de Y no ve envios, errores ni confirmaciones de X, con el rol del backend ni con el del worker", async () => {
    const l = await listoX();
    const id = await envioDe(l);
    expect(veredicto(await transicionar(id, "subiendo"))).toBe("ok");
    expect(veredicto(await transicionar(id, "rechazado", { errores: ERRORES_2 }))).toBe("ok");
    const cid = (await admin.query("select id from envio_confirmacion where envio_id = $1", [id])).rows[0].id as string;

    const desdeY = (db: ContappDb, tabla: string, col = "id", valor = id) =>
      correr(db, { tenantId: Y, userId: uy }, `select ${col} from ${tabla} where ${col} = $1`, [valor]);
    for (const db of [backend, worker]) {
      const e = await desdeY(db, "envio_sire");
      expect(e.ok && e.rows).toEqual([]);
      const r = await desdeY(db, "envio_sire_error", "envio_id");
      expect(r.ok && r.rows).toEqual([]);
    }
    const k = await desdeY(backend, "envio_confirmacion", "id", cid);
    expect(k.ok && k.rows).toEqual([]);
    // Control: en su propio estudio si lo ve.
    const propio = await correr(backend, { tenantId: X, userId: ux }, "select id from envio_sire where id = $1", [id]);
    expect(propio.ok && propio.rows).toHaveLength(1);
  });

  it("sin contexto de estudio no se ve ninguna fila (fallo cerrado)", async () => {
    const l = await listoX();
    await envioDe(l);
    for (const t of TABLAS_ENVIO) {
      const r = await llamar(admin, `select count(*)::int as n from ${t}`, [], "contapp_backend");
      expect(r.ok ? r.rows[0].n : r.code, t).toBe(0);
    }
  });

  it("Y no puede preparar, confirmar ni cambiar el estado de lo de X: P0002 y nada cambia", async () => {
    await ec.bandera(Y, true);
    const l = await listoX();
    expect(veredicto(await preparar(l, { tenant: Y, user: uy }))).toBe("P0002");
    const cid = await confirmable(l);
    expect(veredicto(await confirmarOk(cid, l, { tenant: Y, user: uy }))).toBe("P0002");
    const id = await envioDe(l);
    expect(veredicto(await transicionar(id, "subiendo", { tenant: Y }))).toBe("P0002");
    expect((await ec.filaEnvio(id))?.estado).toBe("pendiente");
  });

  it("escribir con tenant_id de otro estudio, aun con el rol del backend o el worker, es imposible (sin grants)", async () => {
    const l = await listoX();
    const sql = `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, estado, creado_por)
                 values ($1, $2, '202610', 'compras', 'aceptar', 'pendiente', $3)`;
    for (const db of [backend, worker]) {
      const r = await correr(db, { tenantId: Y, userId: uy }, sql, [X, l.c.id, ux]);
      expect(r.ok ? "ok" : r.code).toBe("42501");
    }
  });

  it("la bandera de un estudio no afecta a otro (CA-3/R-4 por estudio)", async () => {
    await ec.bandera(X, true);
    const z = (await ec.estudio()).id;
    const uz = await ec.usuarioDe(z);
    const lz = await ec.listo(z, uz);
    expect(veredicto(await preparar(lz, { tenant: z, user: uz }))).toBe("CA409:escritura_apagada");
    const lx = await listoX();
    expect(veredicto(await preparar(lx))).toBe("ok");
  });
});

// =================================================================================================
describe("0106 · auditoria dentro de las funciones (D-1, CA-10)", () => {
  interface FilaAud {
    accion: string;
    actor_tipo: string;
    usuario_id: string | null;
    cliente_id: string | null;
    entidad: string;
    entidad_id: string;
    datos: Record<string, unknown>;
  }
  const auditoriaEnvio = async (clienteId: string): Promise<FilaAud[]> =>
    (
      await admin.query(
        `select accion, actor_tipo, usuario_id, cliente_id, entidad, entidad_id, datos from auditoria
          where tenant_id = $1 and cliente_id = $2 and accion like 'envio.%' order by ocurrida_en, id`,
        [X, clienteId],
      )
    ).rows;
  const accionesDe = (f: FilaAud[]) => f.map((x) => x.accion).sort();
  /** `datos` sin RUC, SHA-256 completo, token ni texto de SUNAT. */
  function sinSecretos(f: FilaAud[], l: Listo) {
    const t = JSON.stringify(f.map((x) => x.datos));
    expect(t).not.toContain(l.c.ruc);
    expect(t).not.toContain(l.archivo.sha256Zip.toString("hex"));
    expect(t).not.toContain(l.archivo.sha256Zip.toString("base64"));
    expect(t).not.toContain(l.archivo.nombreZip);
    for (const e of ERRORES_2) expect(t).not.toContain(e.mensaje);
    expect(t).not.toMatch(/token|clave|secret/i);
  }

  it("preparar deja una fila envio.preparado: actor usuario, el cliente, la confirmacion como entidad; sin RUC ni SHA-256", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    const f = await auditoriaEnvio(l.c.id);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      accion: "envio.preparado",
      actor_tipo: "usuario",
      usuario_id: ux,
      cliente_id: l.c.id,
      entidad: "envio_confirmacion",
      entidad_id: cid,
    });
    sinSecretos(f, l);
  });

  it("un preparar que falla (interruptor apagado, envio en curso) no deja fila", async () => {
    const l = await listoX();
    await ec.bandera(X, false);
    expect(veredicto(await preparar(l))).toBe("CA409:escritura_apagada");
    await ec.bandera(X, true);
    await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await preparar(l))).toBe("CA409:envio_en_curso");
    expect(await auditoriaEnvio(l.c.id)).toEqual([]);
  });

  it("confirmar deja envio.confirmado (actor usuario, el envio como entidad) ademas del preparado; el doble clic no suma otra", async () => {
    const l = await listoX();
    const cid = await confirmable(l);
    const r = await confirmarOk(cid, l);
    expect(veredicto(r)).toBe("ok");
    const envio = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
    expect(veredicto(await confirmarOk(cid, l))).toBe("CA409:confirmacion_usada");
    const f = await auditoriaEnvio(l.c.id);
    expect(accionesDe(f)).toEqual(["envio.confirmado", "envio.preparado"]);
    expect(f.find((x) => x.accion === "envio.confirmado")).toMatchObject({
      actor_tipo: "usuario",
      usuario_id: ux,
      cliente_id: l.c.id,
      entidad: "envio_sire",
      entidad_id: envio,
    });
    sinSecretos(f, l);
  });

  it("un confirmar que falla (SHA-256 distinto, envio en curso) no deja envio.confirmado", async () => {
    const l = await listoX();
    const c1 = await confirmable(l);
    const c2 = await confirmable(l);
    expect(veredicto(await confirmar(c1, Buffer.alloc(32, 9), l.archivo.periodo))).toBe("CA422:sha256_distinto");
    expect(accionesDe(await auditoriaEnvio(l.c.id))).toEqual(["envio.preparado", "envio.preparado"]);
    expect(veredicto(await confirmarOk(c1, l))).toBe("ok");
    expect(veredicto(await confirmarOk(c2, l))).toBe("CA409:envio_en_curso");
    expect(accionesDe(await auditoriaEnvio(l.c.id))).toEqual(["envio.confirmado", "envio.preparado", "envio.preparado"]);
  });

  it("el reenvio desde un `incierto` verificado deja envio.finalizado {estado: cancelado, motivo: reenvio} del viejo y envio.confirmado del nuevo", async () => {
    const l = await listoX();
    const viejo = await inciertoVerificado(l);
    const cid = await confirmable(l);
    const r = await confirmarOk(cid, l);
    expect(veredicto(r)).toBe("ok");
    const nuevo = (r as { ok: true; rows: { id: string }[] }).rows[0].id;
    const f = await auditoriaEnvio(l.c.id);
    expect(accionesDe(f)).toEqual(["envio.confirmado", "envio.finalizado", "envio.preparado", "envio.verificado"]);
    expect(f.find((x) => x.accion === "envio.finalizado")).toMatchObject({
      entidad: "envio_sire",
      entidad_id: viejo,
      datos: { estado: "cancelado", motivo: "reenvio" },
    });
    expect(f.find((x) => x.accion === "envio.confirmado")).toMatchObject({ entidad_id: nuevo });
    sinSecretos(f, l);
  });

  // [desde, hacia, operacion, argumentos, acciones exactas]; `parcial`: solo exige estas (y ninguna `finalizado`).
  const ARGS_TICKET = () => ({ cod: "01", ticket: TICKET, proxima: ENMEDIO() });
  const ARGS_SEGUIR = () => ({ cod: "02", proxima: ENMEDIO() });
  const CASOS: {
    n: string;
    op: "reemplazar" | "aceptar" | "preliminar";
    desde: EstadoEnvio;
    hacia: EstadoEnvio;
    args: () => Parameters<typeof transicionar>[2];
    esperado: string[];
    parcial?: boolean;
  }[] = [
    { n: "pendiente -> subiendo: nada que auditar", op: "reemplazar", desde: "pendiente", hacia: "subiendo", args: () => ({}), esperado: [] },
    { n: "en_proceso -> en_proceso: nada", op: "reemplazar", desde: "en_proceso", hacia: "en_proceso", args: ARGS_SEGUIR, esperado: [] },
    { n: "primer ticket de un reemplazo", op: "reemplazar", desde: "subiendo", hacia: "en_proceso", args: ARGS_TICKET, esperado: ["envio.ticket_recibido"] },
    { n: "ticket de aceptar propuesta", op: "aceptar", desde: "subiendo", hacia: "en_proceso", args: ARGS_TICKET, esperado: ["envio.propuesta_aceptada"] },
    { n: "ticket de registrar preliminar", op: "preliminar", desde: "subiendo", hacia: "en_proceso", args: ARGS_TICKET, esperado: ["envio.preliminar_registrado"] },
    { n: "corte tras crear la subida", op: "reemplazar", desde: "subiendo", hacia: "incierto", args: () => ({}), esperado: ["envio.incierto"] },
    { n: "incierto -> incierto (sin coincidencia)", op: "reemplazar", desde: "incierto", hacia: "incierto", args: () => ({}), esperado: ["envio.verificado"] },
    { n: "incierto -> en_proceso (coincidencia)", op: "reemplazar", desde: "incierto", hacia: "en_proceso", args: ARGS_TICKET, esperado: ["envio.verificado"], parcial: true },
    { n: "sin_respuesta -> en_proceso", op: "reemplazar", desde: "sin_respuesta", hacia: "en_proceso", args: ARGS_SEGUIR, esperado: ["envio.verificado"] },
    { n: "estado_desconocido -> en_proceso", op: "reemplazar", desde: "estado_desconocido", hacia: "en_proceso", args: ARGS_SEGUIR, esperado: ["envio.verificado"] },
    { n: "estado_desconocido -> sin_errores", op: "reemplazar", desde: "estado_desconocido", hacia: "sin_errores", args: () => ({ cod: "04" }), esperado: ["envio.finalizado", "envio.verificado"] },
    { n: "sin_respuesta -> con_errores", op: "reemplazar", desde: "sin_respuesta", hacia: "con_errores", args: () => ({ cod: "03", errores: ERRORES_2 }), esperado: ["envio.finalizado", "envio.verificado"] },
    { n: "en_proceso -> sin_errores", op: "reemplazar", desde: "en_proceso", hacia: "sin_errores", args: () => ({ cod: "04" }), esperado: ["envio.finalizado"] },
    { n: "en_proceso -> con_errores", op: "reemplazar", desde: "en_proceso", hacia: "con_errores", args: () => ({ cod: "03", errores: ERRORES_2 }), esperado: ["envio.finalizado"] },
    { n: "subiendo -> rechazado", op: "reemplazar", desde: "subiendo", hacia: "rechazado", args: () => ({ errores: ERRORES_2 }), esperado: ["envio.finalizado"] },
    { n: "pendiente -> cancelado", op: "reemplazar", desde: "pendiente", hacia: "cancelado", args: () => ({}), esperado: ["envio.finalizado"] },
    { n: "subiendo -> requiere_no_domiciliados", op: "preliminar", desde: "subiendo", hacia: "requiere_no_domiciliados", args: () => ({}), esperado: ["envio.finalizado"] },
  ];

  it.each(CASOS)("transicionar ($n)", async ({ op, desde, hacia, args, esperado, parcial }) => {
    const l = await listoX();
    const id = await ec.envio(X, l.c, ux, {
      operacion: op,
      archivoId: op === "reemplazar" ? l.archivo.id : null,
      estado: desde,
      numTicket: ticketDe(desde),
    });
    expect(veredicto(await transicionar(id, hacia, args()))).toBe("ok");
    const f = await auditoriaEnvio(l.c.id);
    if (parcial) {
      expect(accionesDe(f).filter((a) => a === "envio.verificado")).toEqual(esperado);
      expect(accionesDe(f)).not.toContain("envio.finalizado");
    } else {
      expect(accionesDe(f)).toEqual([...esperado].sort());
    }
    for (const x of f) expect(x).toMatchObject({ cliente_id: l.c.id, entidad: "envio_sire", entidad_id: id });
    const fin = f.find((x) => x.accion === "envio.finalizado");
    if (fin) expect(fin.datos).toMatchObject({ estado: hacia });
    sinSecretos(f, l);
  });

  it("una transicion que falla (invalida, ticket ausente, estudio ajeno) no deja fila", async () => {
    const l = await listoX();
    const pendiente = await ec.envio(X, l.c, ux, { operacion: "reemplazar", archivoId: l.archivo.id, estado: "pendiente" });
    expect(veredicto(await transicionar(pendiente, "en_proceso", ARGS_TICKET()))).toBe("CA409:transicion_invalida");
    expect(veredicto(await transicionar(pendiente, "subiendo", { tenant: Y }))).toBe("P0002");
    const c2 = await listoX();
    const subiendo = await ec.envio(X, c2.c, ux, { operacion: "reemplazar", archivoId: c2.archivo.id, estado: "subiendo" });
    expect(veredicto(await transicionar(subiendo, "en_proceso", { cod: "01" }))).toBe("22023");
    expect(await auditoriaEnvio(l.c.id)).toEqual([]);
    expect(await auditoriaEnvio(c2.c.id)).toEqual([]);
  });

  it("estudio_escritura_sire_fijar deja plataforma.escritura_cambiada {habilitada} con el actor de la sesion, en ese estudio y sin secretos; la sesion invalida no deja fila", async () => {
    const a = await administradorVerificado();
    const z = (await ec.estudio()).id;
    const otro = (await ec.estudio()).id;
    const filas = async (t: string): Promise<any[]> =>
      (
        await admin.query(
          `select accion, actor_tipo, usuario_id, trabajo_id, cliente_id, datos from auditoria
            where tenant_id = $1 and accion = 'plataforma.escritura_cambiada' order by ocurrida_en, id`,
          [t],
        )
      ).rows;
    const mala = await llamar(app, SQL.bandera, [randomBytes(32), z, true]);
    expect(mala.ok ? "ok" : mala.code).toBe("42501");
    expect(await filas(z)).toEqual([]);
    expect((await llamar(app, SQL.bandera, [a.sesion, z, true])).ok).toBe(true);
    expect((await llamar(app, SQL.bandera, [a.sesion, z, false])).ok).toBe(true);
    const f = await filas(z);
    expect(f.map((x) => x.datos.habilitada)).toEqual([true, false]);
    for (const x of f)
      expect(x).toMatchObject({ accion: "plataforma.escritura_cambiada", actor_tipo: "usuario", usuario_id: a.usuario.id, trabajo_id: null, cliente_id: null });
    expect(JSON.stringify(f)).not.toMatch(/token|clave|secret/i);
    expect(await filas(otro), "solo el estudio cambiado").toEqual([]);
  });

  it("auditoria_accion_valida admite las 9 acciones de 032 y sigue rechazando las ajenas (23514)", async () => {
    const cliente = await ec.cliente(X);
    const NUEVAS = [
      "envio.preparado",
      "envio.confirmado",
      "envio.ticket_recibido",
      "envio.finalizado",
      "envio.incierto",
      "envio.verificado",
      "envio.propuesta_aceptada",
      "envio.preliminar_registrado",
      "plataforma.escritura_cambiada",
    ];
    expect(NUEVAS).toHaveLength(9);
    const ins = (accion: string) =>
      enRevertida(admin, async (c) => {
        await c.query(
          `insert into auditoria (tenant_id, actor_tipo, usuario_id, accion, cliente_id, entidad, entidad_id, datos)
           values ($1, 'usuario', $2, $3, $4, 'envio_sire', $5, '{}'::jsonb)`,
          [X, ux, accion, accion.startsWith("plataforma.") ? null : cliente.id, randomUUID()],
        );
      });
    for (const a of [...NUEVAS, "cliente.creado", "regla.creada"]) expect((await ins(a)).ok, a).toBe(true);
    for (const a of ["envio.enviado", "envio.cancelado", "envio.reenviado", "plataforma.escritura_apagada", "plataforma.escritura"]) {
      const mala = await ins(a);
      expect(mala.ok ? "ok" : mala.code, a).toBe("23514");
    }
  });
});

// =================================================================================================
describe("0106 · funciones: SECURITY DEFINER acotadas (patron de 026)", () => {
  const ESPERADO: Record<keyof typeof FIRMAS, { dueno: string; ejecuta: string }> = {
    preparar: { dueno: "contapp_migrator", ejecuta: "contapp_backend" },
    confirmar: { dueno: "contapp_migrator", ejecuta: "contapp_backend" },
    transicionar: { dueno: "contapp_migrator", ejecuta: "contapp_worker" },
    bandera: { dueno: "contapp_auth", ejecuta: "contapp_backend" },
    encolarConsulta: { dueno: "contapp_migrator", ejecuta: "contapp_worker" },
  };

  it.each(Object.entries(FIRMAS) as [keyof typeof FIRMAS, string][])(
    "%s: SECURITY DEFINER del dueno esperado, search_path fijo, sin superusuario ni BYPASSRLS",
    async (clave, firma) => {
      const f = await infoFuncion(admin, firma).catch(() => undefined);
      expect(f, `falta la funcion ${firma} (0106)`).toBeDefined();
      expect(f?.secdef).toBe(true);
      expect(f?.dueno).toBe(ESPERADO[clave].dueno);
      expect(f?.duenoSuper).toBe(false);
      expect(f?.duenoBypass).toBe(false);
      expect(f?.config.some((c: string) => /^search_path=pg_catalog,\s*pg_temp$/.test(c))).toBe(true);
    },
  );

  it.each(Object.entries(FIRMAS) as [keyof typeof FIRMAS, string][])(
    "%s: EXECUTE solo para su rol (ni PUBLIC, ni el otro rol de la app, ni app ni platform)",
    async (clave, firma) => {
      expect(await conExecute(admin, firma, ROLES_EXEC).catch(() => ["falta la funcion"])).toEqual([ESPERADO[clave].ejecuta]);
    },
  );
});

// =================================================================================================
// T10b (plan D-22, migracion 0108): el worker encola la siguiente consulta del ticket con una funcion acotada (no tiene INSERT en
// job_registro, 0018). `sire.ticket.consultar {envioId}`, prioridad `programado` (D-23: sin avisos intermedios), su `disponible_desde`,
// sin creador (seguimiento del sistema), solo para envios NO finales del estudio de la sesion. Dedupe: si ya hay una consulta en cola
// del envio (la del backend o una anterior), la devuelve; la clave es la de 008 (`claveDedupe`) salvo que la ocupe un trabajo en curso
// (el propio que encola), y entonces la alterna `[..., "seguimiento"]`: nunca 23505 con el trabajo que la pide.
const TIPO_CONSULTA = "sire.ticket.consultar";
const claveBase = (clienteId: string, envioId: string): Buffer =>
  createHash("sha256").update(`["${TIPO_CONSULTA}","${clienteId}",{"envioId":"${envioId}"}]`, "utf8").digest();
const claveAlterna = (clienteId: string, envioId: string): Buffer =>
  createHash("sha256").update(`["${TIPO_CONSULTA}","${clienteId}",{"envioId":"${envioId}"},"seguimiento"]`, "utf8").digest();

const encolarConsulta = (envioId: string | null, desde: Date | string | null, o: { db?: ContappDb; tenant?: string } = {}) =>
  correr(o.db ?? worker, { tenantId: o.tenant ?? X }, SQL.encolarConsulta, [
    envioId,
    desde instanceof Date ? desde.toISOString() : desde,
  ]);

async function consultasDe(envioId: string): Promise<Record<string, any>[]> {
  return (
    await admin.query(
      `select id, tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por, intentos,
              max_intentos, disponible_desde
         from job_registro where tipo = $1 and parametros ->> 'envioId' = $2 order by creado_en, id`,
      [TIPO_CONSULTA, envioId],
    )
  ).rows;
}

describe("0108 · D-22: encolar la consulta del ticket desde el worker", () => {
  it("envio `en_proceso`: un trabajo `sire.ticket.consultar` programado, en cola, con su disponible_desde, sin creador y la clave de 008", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux2, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    const desde = new Date(Date.now() + 15_000);
    const r = await encolarConsulta(id, desde);
    expect(veredicto(r)).toBe("ok");
    const fila = (r as { ok: true; rows: any[] }).rows[0];
    expect(fila).toMatchObject({ nuevo: true, estado: "en_cola" });
    const js = await consultasDe(id);
    expect(js).toHaveLength(1);
    const j = js[0]!;
    expect(j.id).toBe(fila.id);
    const config = (await admin.query("select reintentos from config_sistema where cola = 'sire'")).rows[0];
    expect(j).toMatchObject({
      tenant_id: X,
      cliente_id: c.id,
      ruc: c.ruc,
      tipo: TIPO_CONSULTA,
      cola: "sire",
      canal: "sire",
      prioridad: "programado",
      estado: "en_cola",
      parametros: { envioId: id },
      creado_por: null,
      intentos: 0,
      max_intentos: Number(config.reintentos) + 1,
    });
    expect(new Date(j.disponible_desde).getTime()).toBe(desde.getTime());
    expect(Buffer.from(j.clave_dedupe).equals(claveBase(c.id, id)), "misma clave que `claveDedupe` de 008 (el «Verificar» del backend)").toBe(true);
  });

  it("sin duplicar: con una consulta ya en cola del envio (la anterior o la del backend) devuelve esa y no crea otra", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    const r1 = await encolarConsulta(id, new Date(Date.now() + 5_000));
    const r2 = await encolarConsulta(id, new Date(Date.now() + 60_000));
    expect([veredicto(r1), veredicto(r2)]).toEqual(["ok", "ok"]);
    const [a, b] = [(r1 as any).rows[0], (r2 as any).rows[0]];
    expect(b).toMatchObject({ id: a.id, nuevo: false });
    expect(await consultasDe(id)).toHaveLength(1);

    // La que encolo el backend («Verificar», interactivo, con la clave de 008): tambien cuenta.
    const id2 = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "incierto", periodo: "202609" });
    const delBackend = await ec.job(X, c, {
      tipo: TIPO_CONSULTA,
      prioridad: "interactivo",
      parametros: { envioId: id2 },
      claveDedupe: claveBase(c.id, id2),
      creadoPor: ux,
    });
    const r3 = await encolarConsulta(id2, new Date(Date.now() + 5_000));
    expect((r3 as any).rows?.[0]).toMatchObject({ id: delBackend, nuevo: false });
    expect(await consultasDe(id2)).toHaveLength(1);
  });

  it("con el propio trabajo de consulta en curso (misma clave, `ejecutando`) encola la siguiente sin 23505; la que sigue alterna la clave", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    const enCurso = await ec.job(X, c, {
      tipo: TIPO_CONSULTA,
      prioridad: "programado",
      estado: "ejecutando",
      parametros: { envioId: id },
      claveDedupe: claveBase(c.id, id),
    });
    const r = await encolarConsulta(id, new Date(Date.now() + 30_000));
    expect(veredicto(r)).toBe("ok");
    const nueva = (r as any).rows[0];
    expect(nueva).toMatchObject({ nuevo: true, estado: "en_cola" });
    expect(nueva.id).not.toBe(enCurso);
    const js = await consultasDe(id);
    expect(js.map((j) => j.estado).sort()).toEqual(["ejecutando", "en_cola"]);
    const enCola = js.find((j) => j.estado === "en_cola")!;
    expect(Buffer.from(enCola.clave_dedupe).equals(claveAlterna(c.id, id))).toBe(true);
    // Otra llamada mientras tanto: la misma en cola.
    const r2 = await encolarConsulta(id, new Date(Date.now() + 30_000));
    expect((r2 as any).rows?.[0]).toMatchObject({ id: nueva.id, nuevo: false });
    // Termina el que corria y arranca el alterno: la siguiente vuelve a la clave de 008.
    await admin.query("update job_registro set estado = 'completado', terminado_en = now() where id = $1", [enCurso]);
    await admin.query("update job_registro set estado = 'ejecutando', iniciado_en = now() where id = $1", [nueva.id]);
    const r3 = await encolarConsulta(id, new Date(Date.now() + 60_000));
    expect((r3 as any).rows?.[0]).toMatchObject({ nuevo: true });
    const ultima = (await consultasDe(id)).find((j) => j.estado === "en_cola")!;
    expect(Buffer.from(ultima.clave_dedupe).equals(claveBase(c.id, id))).toBe(true);
  });

  it("dos llamadas a la vez del mismo envio: una sola consulta en cola (nunca 23505 ni 40P01)", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    const desde = new Date(Date.now() + 5_000);
    const rs = await Promise.all([encolarConsulta(id, desde), encolarConsulta(id, desde), encolarConsulta(id, desde)]);
    expect(rs.map(veredicto)).toEqual(["ok", "ok", "ok"]);
    expect(rs.filter((r) => (r as any).rows[0].nuevo === true)).toHaveLength(1);
    expect(await consultasDe(id)).toHaveLength(1);
  });

  it.each(EN_CURSO)("solo no finales: `%s` se encola", async (estado) => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado, numTicket: ticketDe(estado) });
    expect(veredicto(await encolarConsulta(id, new Date()))).toBe("ok");
    expect(await consultasDe(id)).toHaveLength(1);
  });

  it.each(FINALES)("un envio final (`%s`) -> CA409 transicion_invalida y no encola nada", async (estado) => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, {
      operacion: estado === "requiere_no_domiciliados" ? "preliminar" : "aceptar",
      estado,
      numTicket: ticketDe(estado),
    });
    expect(veredicto(await encolarConsulta(id, new Date()))).toBe("CA409:transicion_invalida");
    expect(await consultasDe(id)).toEqual([]);
  });

  it("aislamiento: el envio de otro estudio (o inexistente) -> P0002 sin encolar; lo encolado queda en el estudio de la sesion", async () => {
    const cy = await ec.cliente(Y);
    const ajeno = await ec.envio(Y, cy, uy, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await encolarConsulta(ajeno, new Date(), { tenant: X }))).toBe("P0002");
    expect(veredicto(await encolarConsulta(randomUUID(), new Date(), { tenant: X }))).toBe("P0002");
    expect(await consultasDe(ajeno)).toEqual([]);
    expect(veredicto(await encolarConsulta(ajeno, new Date(), { tenant: Y }))).toBe("ok");
    const js = await consultasDe(ajeno);
    expect(js.map((j) => j.tenant_id)).toEqual([Y]);
    // Con la sesion de X la RLS no deja ver el trabajo de Y.
    const visto = await correr(worker, { tenantId: X }, "select count(*)::int as n from job_registro where id = $1", [js[0]!.id]);
    expect((visto as any).rows[0].n).toBe(0);
  });

  it("permiso: el backend no tiene EXECUTE (42501); el worker sin estudio tampoco entra (42501)", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await encolarConsulta(id, new Date(), { db: backend }))).toBe("42501");
    const sinEstudio = await llamar(admin, SQL.encolarConsulta, [id, new Date().toISOString()], "contapp_worker");
    expect(sinEstudio.ok ? "ok" : sinEstudio.code).toBe("42501");
    expect(await consultasDe(id)).toEqual([]);
  });

  it("entradas: envio o disponible_desde nulos, o disponible_desde a mas de un dia -> 22023; uno pasado queda disponible ya", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await encolarConsulta(null, new Date()))).toBe("22023");
    expect(veredicto(await encolarConsulta(id, null))).toBe("22023");
    expect(veredicto(await encolarConsulta(id, new Date(Date.now() + 25 * 3_600_000)))).toBe("22023");
    expect(veredicto(await encolarConsulta(id, "infinity"))).toBe("22023");
    expect(await consultasDe(id)).toEqual([]);
    const antes = Date.now();
    expect(veredicto(await encolarConsulta(id, new Date(antes - 3_600_000)))).toBe("ok");
    const [j] = await consultasDe(id);
    expect(new Date(j!.disponible_desde).getTime()).toBeGreaterThanOrEqual(antes - 1_000);
  });

  it("los errores no revelan ids, RUC ni el estado del envio (mensajes fijos)", async () => {
    const cy = await ec.cliente(Y);
    const ajeno = await ec.envio(Y, cy, uy, { operacion: "aceptar", estado: "sin_errores", numTicket: TICKET });
    for (const r of [await encolarConsulta(ajeno, new Date()), await encolarConsulta(ajeno, new Date(), { tenant: Y })]) {
      expect(r.ok).toBe(false);
      const m = (r as { message: string }).message;
      expect(m).not.toContain(ajeno);
      expect(m).not.toContain(cy.ruc);
      expect(m).not.toContain("sin_errores");
    }
  });
});

// =================================================================================================
// T10b (plan D-23, CA-10, migracion 0108): `envio_sire_transicionar` avisa al CREADOR del envio cuando el estado nuevo es final, en la
// misma transaccion (como `notificacion_trabajo_terminado` de 017: solo si su membresia sigue activa, por `interno.notificar`). Tipo
// `envio_finalizado`, `params` {operacion, libro, periodo, estado} (sin RUC, ticket, SHA-256 ni texto de SUNAT), cliente del envio, sin
// trabajo, clave `envio_finalizado:<envioId>` (uno por envio).
async function avisosDe(envioId: string): Promise<Record<string, any>[]> {
  return (
    await admin.query(
      `select tenant_id, usuario_id, tipo, cliente_id, trabajo_id, params, clave_dedupe from notificacion
        where clave_dedupe = $1 order by creada_en, id`,
      [`envio_finalizado:${envioId}`],
    )
  ).rows;
}

async function avisosDelEstudio(tenantId: string): Promise<number> {
  return Number(
    (await admin.query("select count(*)::int as n from notificacion where tenant_id = $1 and tipo = 'envio_finalizado'", [tenantId]))
      .rows[0].n,
  );
}

describe("0108 · D-23 (CA-10): aviso al creador al llegar a un estado final", () => {
  const CAMINO: Record<string, { desde: EstadoEnvio; operacion: "aceptar" | "preliminar"; errores?: unknown }> = {
    con_errores: { desde: "en_proceso", operacion: "aceptar", errores: ERRORES_2 },
    sin_errores: { desde: "en_proceso", operacion: "aceptar" },
    rechazado: { desde: "subiendo", operacion: "aceptar", errores: ERRORES_2 },
    cancelado: { desde: "pendiente", operacion: "aceptar" },
    requiere_no_domiciliados: { desde: "subiendo", operacion: "preliminar" },
  };

  it.each(FINALES)("`%s`: una notificacion `envio_finalizado` para el creador, con codigos y sin datos sensibles", async (final) => {
    const cam = CAMINO[final]!;
    const l = await listoX("compras", "202608");
    const id = await ec.envio(X, l.c, ux2, { operacion: cam.operacion, estado: cam.desde, numTicket: ticketDe(cam.desde), periodo: "202608" });
    const r = await transicionar(id, final, { errores: cam.errores ?? null });
    expect(veredicto(r)).toBe("ok");
    const avisos = await avisosDe(id);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toEqual({
      tenant_id: X,
      usuario_id: ux2,
      tipo: "envio_finalizado",
      cliente_id: l.c.id,
      trabajo_id: null,
      params: { operacion: cam.operacion, libro: "compras", periodo: "202608", estado: final },
      clave_dedupe: `envio_finalizado:${id}`,
    });
    const texto = JSON.stringify(avisos[0]!.params);
    expect(texto).not.toContain(l.c.ruc);
    expect(texto).not.toContain(TICKET);
    expect(texto).not.toMatch(/previamente|nombre del archivo|sha|token/i);
  });

  it("los estados no finales no avisan (sin avisos intermedios)", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "pendiente" });
    for (const [hacia, o] of [
      ["subiendo", {}],
      ["en_proceso", { ticket: TICKET }],
      ["en_proceso", {}],
      ["estado_desconocido", {}],
      ["sin_respuesta", {}],
      ["en_proceso", {}],
    ] as [string, { ticket?: string }][]) {
      expect(veredicto(await transicionar(id, hacia, o)), hacia).toBe("ok");
    }
    const inc = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "incierto", periodo: "202607" });
    expect(veredicto(await transicionar(inc, "incierto"))).toBe("ok");
    expect(await avisosDe(id)).toEqual([]);
    expect(await avisosDe(inc)).toEqual([]);
  });

  it("uno por envio y solo al creador: los demas miembros del estudio y el otro estudio no reciben nada", async () => {
    const antesY = await avisosDelEstudio(Y);
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux2, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await transicionar(id, "sin_errores"))).toBe("ok");
    // Un final no sale a otro estado: repetirlo es CA409 y no deja otro aviso.
    expect(veredicto(await transicionar(id, "sin_errores"))).toBe("CA409:transicion_invalida");
    const avisos = await avisosDe(id);
    expect(avisos.map((a) => a.usuario_id)).toEqual([ux2]);
    expect(avisos.some((a) => a.usuario_id === ux)).toBe(false);
    expect(await avisosDelEstudio(Y)).toBe(antesY);
  });

  it("otro estudio: transicionar el envio de X con la sesion de Y es P0002 y no avisa a nadie", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    expect(veredicto(await transicionar(id, "sin_errores", { tenant: Y }))).toBe("P0002");
    expect(await avisosDe(id)).toEqual([]);
    expect((await ec.filaEnvio(id))?.estado).toBe("en_proceso");
  });

  it("en la misma transaccion: si se revierte, no queda aviso; con el creador desactivado no se avisa (como 017)", async () => {
    const c = await ec.cliente(X);
    const id = await ec.envio(X, c, ux, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET });
    await expect(
      worker.withTenant({ tenantId: X }, async (tx) => {
        await tx.query(SQL.transicionar, [id, "con_errores", null, null, null, JSON.stringify(ERRORES_2)]);
        throw new Error("revertir");
      }),
    ).rejects.toThrow("revertir");
    expect(await avisosDe(id)).toEqual([]);
    expect((await ec.filaEnvio(id))?.estado).toBe("en_proceso");

    const baja = await ec.miembro(X, "contador");
    const id2 = await ec.envio(X, c, baja.id, { operacion: "aceptar", estado: "en_proceso", numTicket: TICKET, periodo: "202605" });
    await admin.query("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [X, baja.id]);
    expect(veredicto(await transicionar(id2, "sin_errores"))).toBe("ok");
    expect(await avisosDe(id2)).toEqual([]);
  });
});

// =================================================================================================
// T15 (plan D-24, migracion 0109; H-032-1-1 a H-032-1-3): un envio `pendiente` nunca sobrevive a su trabajo de escritura. Cuando el
// trabajo `sire.reemplazo.enviar` | `sire.propuesta.aceptar` | `sire.preliminar.registrar` llega a `cancelado` o `error` (lo cancele el
// usuario por el backend, el despachador de 008 o lo termine el ejecutor), un trigger de la BD pasa el envio a `cancelado` en la misma
// transaccion, audita `envio.finalizado {estado: cancelado, motivo}` y avisa al creador (D-23), salvo que lo cancelara el propio creador.
// Un envio en `subiendo` o mas alla no se toca (R-3). Archivar el cliente con un envio que un trabajo lleva adelante es CA409.
const TIPO_DE_OPERACION = {
  reemplazar: "sire.reemplazo.enviar",
  aceptar: "sire.propuesta.aceptar",
  preliminar: "sire.preliminar.registrar",
} as const;

async function finalizadosDe(envioId: string): Promise<{ actor_tipo: string; usuario_id: string | null; datos: Record<string, unknown> }[]> {
  return (
    await admin.query(
      `select actor_tipo, usuario_id, datos from auditoria where tenant_id = $1 and entidad_id = $2 and accion = 'envio.finalizado'
        order by ocurrida_en, id`,
      [X, envioId],
    )
  ).rows;
}

/** Envio `estado` de `operacion` con su trabajo de escritura (`en_cola` salvo que se pida otro), creado por `creador`. */
async function envioConTrabajo(
  o: { operacion?: "reemplazar" | "aceptar" | "preliminar"; estado?: EstadoEnvio; trabajo?: string; creador?: string; periodo?: string } = {},
): Promise<{ c: { id: string; ruc: string }; envioId: string; jobId: string }> {
  const operacion = o.operacion ?? "aceptar";
  const creador = o.creador ?? ux2;
  // Un reemplazo exige su archivo (CHECK envio_sire_operacion_reemplazar_completa).
  const l = operacion === "reemplazar" ? await listoX("compras", o.periodo ?? "202610") : null;
  const c = l?.c ?? (await ec.cliente(X));
  const envioId = await ec.envio(X, c, creador, {
    operacion,
    ...(l === null ? {} : { archivoId: l.archivo.id }),
    estado: o.estado ?? "pendiente",
    numTicket: ticketDe(o.estado ?? "pendiente"),
    periodo: o.periodo ?? "202610",
  });
  const jobId = await ec.job(X, c, {
    tipo: TIPO_DE_OPERACION[operacion],
    estado: o.trabajo ?? "en_cola",
    parametros: { envioId },
    creadoPor: creador,
  });
  return { c, envioId, jobId };
}

const terminarTrabajo = (
  jobId: string,
  desde: string,
  hacia: string,
  motivo: string | null,
  o: { db?: ContappDb; user?: string } = {},
): Promise<Resultado> =>
  correr(
    o.db ?? worker,
    { tenantId: X, ...(o.user === undefined ? {} : { userId: o.user }) },
    `update job_registro set estado = $3, motivo = $4, terminado_en = now(), actualizado_en = now()
      where id = $1 and estado = $2 returning id`,
    [jobId, desde, hacia, motivo],
  );

describe("0109 · D-24: el envio `pendiente` se cierra cuando su trabajo de escritura termina sin subir", () => {
  it.each(["reemplazar", "aceptar", "preliminar"] as const)(
    "%s: el Dueno cancela el trabajo en cola (backend) -> envio `cancelado`, envio.finalizado {motivo: trabajo_cancelado} y aviso al creador",
    async (operacion) => {
      const { c, envioId, jobId } = await envioConTrabajo({ operacion });
      const r = await terminarTrabajo(jobId, "en_cola", "cancelado", "cancelado_usuario", { db: backend, user: ux });
      expect(veredicto(r)).toBe("ok");
      const e = await ec.filaEnvio(envioId);
      expect(e?.estado).toBe("cancelado");
      expect(e?.proxima_consulta).toBeNull();
      const aud = await finalizadosDe(envioId);
      expect(aud).toHaveLength(1);
      expect(aud[0]).toMatchObject({ actor_tipo: "usuario", usuario_id: ux, datos: { estado: "cancelado", motivo: "trabajo_cancelado" } });
      expect(JSON.stringify(aud[0]!.datos)).not.toContain(c.ruc);
      const avisos = await avisosDe(envioId);
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toMatchObject({ usuario_id: ux2, tipo: "envio_finalizado", trabajo_id: null, cliente_id: c.id });
      expect(avisos[0]!.params).toEqual({ operacion, libro: "compras", periodo: "202610", estado: "cancelado" });
    },
  );

  it("el creador cancela su propio trabajo: envio cancelado y auditado, sin aviso para si mismo", async () => {
    const { envioId, jobId } = await envioConTrabajo({ creador: ux2 });
    expect(veredicto(await terminarTrabajo(jobId, "en_cola", "cancelado", "cancelado_usuario", { db: backend, user: ux2 }))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("cancelado");
    expect(await finalizadosDe(envioId)).toHaveLength(1);
    expect(await avisosDe(envioId)).toEqual([]);
  });

  it.each([
    ["en_cola", "cancelado", "acceso_retirado", "sin_permiso"],
    ["en_cola", "cancelado", "credencial_invalida", "credencial_invalida"],
    ["ejecutando", "error", "credencial_invalida", "credencial_invalida"],
    ["ejecutando", "error", "sunat_no_responde", "error_previo_a_subida"],
    ["ejecutando", "error", "error_interno", "error_previo_a_subida"],
  ] as const)("worker %s -> %s (%s): envio `cancelado` con motivo %s, actor sistema", async (desde, hacia, motivo, esperado) => {
    const { envioId, jobId } = await envioConTrabajo({ trabajo: desde });
    expect(veredicto(await terminarTrabajo(jobId, desde, hacia, motivo))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("cancelado");
    const aud = await finalizadosDe(envioId);
    expect(aud.map((a) => a.datos)).toEqual([{ estado: "cancelado", motivo: esperado }]);
    expect(aud[0]!.actor_tipo).toBe("sistema");
    expect(await avisosDe(envioId)).toHaveLength(1);
  });

  it("acceso_retirado con el cliente archivado -> motivo cliente_archivado", async () => {
    const { c, envioId, jobId } = await envioConTrabajo();
    // El cliente se archivo por fuera (p. ej. antes de 0109): se siembra sin disparar triggers.
    const k = await admin.connect();
    try {
      await k.query("SET session_replication_role = replica");
      await k.query("update cliente set archivado_at = now() where id = $1", [c.id]);
    } finally {
      k.release(true);
    }
    expect(veredicto(await terminarTrabajo(jobId, "en_cola", "cancelado", "acceso_retirado"))).toBe("ok");
    expect((await finalizadosDe(envioId)).map((a) => a.datos)).toEqual([{ estado: "cancelado", motivo: "cliente_archivado" }]);
  });

  // T18 (D-26, 0110): `subiendo` pasa a `incierto` y `en_proceso` sin consulta viva a `sin_respuesta` (antes, 0109 no los tocaba).
  it("R-3: con el envio ya en `incierto`, el `error` del trabajo no lo toca (ni auditoria ni aviso)", async () => {
    const { envioId, jobId } = await envioConTrabajo({ estado: "incierto", trabajo: "ejecutando" });
    expect(veredicto(await terminarTrabajo(jobId, "ejecutando", "error", "sunat_no_responde"))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("incierto");
    expect(await finalizadosDe(envioId)).toEqual([]);
    expect(await inciertosDe(envioId)).toEqual([]);
    expect(await avisosDe(envioId)).toEqual([]);
  });

  it("solo el estado final cuenta: completado, en_cola -> ejecutando y el reintento (ejecutando -> en_cola) no tocan el envio", async () => {
    const a = await envioConTrabajo();
    expect(veredicto(await terminarTrabajo(a.jobId, "en_cola", "ejecutando", null))).toBe("ok");
    expect(veredicto(await terminarTrabajo(a.jobId, "ejecutando", "en_cola", "sunat_no_responde"))).toBe("ok");
    expect((await ec.filaEnvio(a.envioId))?.estado).toBe("pendiente");
    const b = await envioConTrabajo({ trabajo: "ejecutando" });
    expect(veredicto(await terminarTrabajo(b.jobId, "ejecutando", "completado", null))).toBe("ok");
    expect((await ec.filaEnvio(b.envioId))?.estado).toBe("pendiente");
  });

  it("solo los tres tipos de escritura y su propio envio: la consulta del ticket, otra operacion, otro cliente u otro estudio no cierran nada", async () => {
    const c = await ec.cliente(X);
    const pend = await ec.envio(X, c, ux2, { operacion: "aceptar", estado: "pendiente" });
    const otroCliente = await ec.cliente(X);
    const cy = await ec.cliente(Y);
    const ajeno = await ec.envio(Y, cy, uy, { operacion: "aceptar", estado: "pendiente" });
    const jobs = [
      await ec.job(X, c, { tipo: "sire.ticket.consultar", parametros: { envioId: pend }, creadoPor: ux2 }),
      await ec.job(X, c, { tipo: "sire.reemplazo.enviar", parametros: { envioId: pend }, creadoPor: ux2 }), // operacion distinta
      await ec.job(X, otroCliente, { tipo: "sire.propuesta.aceptar", parametros: { envioId: pend }, creadoPor: ux2 }),
      await ec.job(X, c, { tipo: "sire.propuesta.aceptar", parametros: { envioId: ajeno }, creadoPor: ux2 }),
      await ec.job(X, c, { tipo: "sire.propuesta.aceptar", parametros: { envioId: "no-es-uuid" }, creadoPor: ux2 }),
    ];
    for (const j of jobs) expect(veredicto(await terminarTrabajo(j, "en_cola", "cancelado", "cancelado_usuario"))).toBe("ok");
    expect((await ec.filaEnvio(pend))?.estado).toBe("pendiente");
    expect((await ec.filaEnvio(ajeno))?.estado).toBe("pendiente");
    expect(await finalizadosDe(pend)).toEqual([]);
  });

  it("en la misma transaccion: si la cancelacion se revierte, el envio sigue `pendiente` sin auditoria ni aviso", async () => {
    const { envioId, jobId } = await envioConTrabajo();
    await expect(
      backend.withTenant({ tenantId: X, userId: ux }, async (tx) => {
        await tx.query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario' where id = $1", [jobId]);
        throw new Error("revertir");
      }),
    ).rejects.toThrow("revertir");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("pendiente");
    expect(await finalizadosDe(envioId)).toEqual([]);
    expect(await avisosDe(envioId)).toEqual([]);
  });

  it("tras el cierre el (cliente, periodo, libro) queda libre: otro envio puede confirmarse (R-2)", async () => {
    const l = await listoX("compras", "202609");
    const envioId = await envioDe(l);
    const jobId = await ec.job(X, l.c, { tipo: "sire.reemplazo.enviar", parametros: { envioId }, creadoPor: ux });
    expect(veredicto(await terminarTrabajo(jobId, "en_cola", "cancelado", "cancelado_usuario", { db: backend, user: ux }))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("cancelado");
    expect(await envioDe(l)).not.toBe(envioId);
  });
});

// =================================================================================================
// T18 (plan D-26, migracion 0110; H-032-2-1, H-032-2-3, H-032-2-4): ningun envio no final sobrevive sin trabajo. El trigger de 0109 se
// recrea: (b) una escritura que termina `cancelado`/`error` con su envio `subiendo` lo deja `incierto` (R-3: «Verificar», nunca se
// reintenta); (c) cualquiera de los 4 tipos que termina asi con el envio `en_proceso`/`estado_desconocido` y sin otra consulta viva del
// mismo envio lo deja `sin_respuesta` («Consultar de nuevo»). Ambos auditados como `envio.incierto {operacion, estado, motivo}`, sin
// aviso (no son finales).
async function inciertosDe(envioId: string): Promise<{ actor_tipo: string; datos: Record<string, unknown> }[]> {
  return (
    await admin.query(
      `select actor_tipo, datos from auditoria where tenant_id = $1 and entidad_id = $2 and accion = 'envio.incierto' order by ocurrida_en, id`,
      [X, envioId],
    )
  ).rows;
}

/** Envio `estado` (con ticket si corresponde) y una consulta del ticket en `trabajo`, sin creador (D-22). */
async function envioConConsulta(
  estado: EstadoEnvio,
  trabajo: "en_cola" | "ejecutando" = "en_cola",
): Promise<{ c: { id: string; ruc: string }; envioId: string; jobId: string }> {
  const c = await ec.cliente(X);
  const envioId = await ec.envio(X, c, ux2, { operacion: "aceptar", estado, numTicket: ticketDe(estado) });
  const jobId = await ec.job(X, c, { tipo: "sire.ticket.consultar", estado: trabajo, parametros: { envioId }, prioridad: "programado" });
  return { c, envioId, jobId };
}

describe("0110 · D-26: ningun envio no final sobrevive sin trabajo", () => {
  it.each([
    ["en_proceso", "en_cola", "cancelado", "credencial_invalida", "credencial_invalida"],
    ["en_proceso", "en_cola", "cancelado", "acceso_retirado", "sin_permiso"],
    ["en_proceso", "ejecutando", "error", "portal_cambio", "portal_cambio"],
    ["en_proceso", "ejecutando", "error", "sunat_no_responde", "sunat_no_responde"],
    ["en_proceso", "ejecutando", "error", "interrumpido", "interrumpido"],
    ["en_proceso", "ejecutando", "error", "error_interno", "error_interno"],
    ["estado_desconocido", "ejecutando", "error", "credencial_invalida", "credencial_invalida"],
  ] as const)(
    "consulta del ticket de un `%s` (%s -> %s %s): el envio pasa a `sin_respuesta`, auditado (motivo %s), sin aviso",
    async (estado, desde, hacia, motivo, esperado) => {
      const { c, envioId, jobId } = await envioConConsulta(estado, desde);
      expect(veredicto(await terminarTrabajo(jobId, desde, hacia, motivo))).toBe("ok");
      const e = await ec.filaEnvio(envioId);
      expect(e?.estado).toBe("sin_respuesta");
      expect(e?.proxima_consulta).toBeNull();
      const aud = await inciertosDe(envioId);
      expect(aud).toEqual([{ actor_tipo: "sistema", datos: { operacion: "aceptar", estado: "sin_respuesta", motivo: esperado } }]);
      expect(JSON.stringify(aud)).not.toContain(c.ruc);
      expect(await finalizadosDe(envioId)).toEqual([]);
      expect(await avisosDe(envioId)).toEqual([]);
    },
  );

  it("el Dueno cancela la consulta en cola por el backend: `sin_respuesta` (motivo trabajo_cancelado), actor usuario", async () => {
    const { envioId, jobId } = await envioConConsulta("en_proceso");
    expect(veredicto(await terminarTrabajo(jobId, "en_cola", "cancelado", "cancelado_usuario", { db: backend, user: ux }))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("sin_respuesta");
    expect((await inciertosDe(envioId)).map((a) => [a.actor_tipo, a.datos["motivo"]])).toEqual([["usuario", "trabajo_cancelado"]]);
  });

  it("con otra consulta viva del mismo envio no cambia; cuando termina la ultima, `sin_respuesta`", async () => {
    const { c, envioId, jobId } = await envioConConsulta("en_proceso", "ejecutando");
    const otra = await ec.job(X, c, { tipo: "sire.ticket.consultar", parametros: { envioId }, prioridad: "programado" });
    expect(veredicto(await terminarTrabajo(jobId, "ejecutando", "error", "portal_cambio"))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("en_proceso");
    expect(await inciertosDe(envioId)).toEqual([]);
    expect(veredicto(await terminarTrabajo(otra, "en_cola", "cancelado", "credencial_invalida"))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("sin_respuesta");
  });

  it.each(["pendiente", "subiendo", "incierto", "sin_respuesta", "sin_errores", "con_errores", "cancelado"] as const)(
    "la consulta que termina con el envio `%s` no lo toca (la escritura o el usuario tienen la salida)",
    async (estado) => {
      const { envioId, jobId } = await envioConConsulta(estado, "ejecutando");
      expect(veredicto(await terminarTrabajo(jobId, "ejecutando", "error", "sunat_no_responde"))).toBe("ok");
      expect((await ec.filaEnvio(envioId))?.estado).toBe(estado);
      expect(await inciertosDe(envioId)).toEqual([]);
    },
  );

  it("completado, el reintento (ejecutando -> en_cola) y la consulta de otro cliente, otro estudio o con envioId invalido no tocan nada", async () => {
    const a = await envioConConsulta("en_proceso", "ejecutando");
    expect(veredicto(await terminarTrabajo(a.jobId, "ejecutando", "en_cola", "sunat_no_responde"))).toBe("ok");
    expect(veredicto(await terminarTrabajo(a.jobId, "en_cola", "ejecutando", null))).toBe("ok");
    expect(veredicto(await terminarTrabajo(a.jobId, "ejecutando", "completado", null))).toBe("ok");
    expect((await ec.filaEnvio(a.envioId))?.estado).toBe("en_proceso");
    const b = await envioConConsulta("en_proceso");
    const otroCliente = await ec.cliente(X);
    const cy = await ec.cliente(Y);
    const ajeno = await ec.envio(Y, cy, uy, { operacion: "aceptar", estado: "en_proceso", numTicket: ticketDe("en_proceso") });
    const jobs = [
      await ec.job(X, otroCliente, { tipo: "sire.ticket.consultar", parametros: { envioId: b.envioId } }),
      await ec.job(X, b.c, { tipo: "sire.ticket.consultar", parametros: { envioId: ajeno } }),
      await ec.job(X, b.c, { tipo: "sire.ticket.consultar", parametros: { envioId: "no-es-uuid" } }),
      await ec.job(X, b.c, { tipo: "sire.propuesta.descargar", parametros: { envioId: b.envioId } }),
    ];
    for (const j of jobs) expect(veredicto(await terminarTrabajo(j, "en_cola", "cancelado", "cancelado_usuario"))).toBe("ok");
    expect((await ec.filaEnvio(b.envioId))?.estado).toBe("en_proceso"); // su propia consulta sigue en cola
    expect((await ec.filaEnvio(ajeno))?.estado).toBe("en_proceso");
  });

  it("en la misma transaccion: si la cancelacion de la consulta se revierte, el envio sigue `en_proceso` sin auditoria", async () => {
    const { envioId, jobId } = await envioConConsulta("en_proceso");
    await expect(
      backend.withTenant({ tenantId: X, userId: ux }, async (tx) => {
        await tx.query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario' where id = $1", [jobId]);
        throw new Error("revertir");
      }),
    ).rejects.toThrow("revertir");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("en_proceso");
    expect(await inciertosDe(envioId)).toEqual([]);
  });

  it.each(["reemplazar", "aceptar", "preliminar"] as const)(
    "%s: el reconciliador da la escritura por `error interrumpido` con el envio `subiendo` -> `incierto` (R-3), auditado, sin aviso",
    async (operacion) => {
      const { envioId, jobId } = await envioConTrabajo({ operacion, estado: "subiendo", trabajo: "ejecutando" });
      expect(veredicto(await terminarTrabajo(jobId, "ejecutando", "error", "interrumpido"))).toBe("ok");
      const e = await ec.filaEnvio(envioId);
      expect(e?.estado).toBe("incierto");
      expect(e?.sin_coincidencia_en ?? null).toBeNull(); // no habilita «Reenviar» sin verificar (D-4)
      expect((await inciertosDe(envioId)).map((a) => a.datos)).toEqual([{ operacion, estado: "incierto", motivo: "interrumpido" }]);
      expect(await finalizadosDe(envioId)).toEqual([]);
      expect(await avisosDe(envioId)).toEqual([]);
    },
  );

  it("una escritura que termina en error con el envio `en_proceso` sin consulta viva (no pudo encolarla) -> `sin_respuesta`; con consulta viva no cambia", async () => {
    const a = await envioConTrabajo({ estado: "en_proceso", trabajo: "ejecutando" });
    expect(veredicto(await terminarTrabajo(a.jobId, "ejecutando", "error", "error_interno"))).toBe("ok");
    expect((await ec.filaEnvio(a.envioId))?.estado).toBe("sin_respuesta");
    expect((await inciertosDe(a.envioId)).map((x) => x.datos)).toEqual([{ operacion: "aceptar", estado: "sin_respuesta", motivo: "error_interno" }]);
    const b = await envioConTrabajo({ estado: "en_proceso", trabajo: "ejecutando" });
    await ec.job(X, b.c, { tipo: "sire.ticket.consultar", parametros: { envioId: b.envioId }, prioridad: "programado" });
    expect(veredicto(await terminarTrabajo(b.jobId, "ejecutando", "error", "error_interno"))).toBe("ok");
    expect((await ec.filaEnvio(b.envioId))?.estado).toBe("en_proceso");
  });

  it("tras `sin_respuesta` el usuario puede «Consultar de nuevo» y archivar el cliente ya no esta bloqueado", async () => {
    const { c, envioId, jobId } = await envioConConsulta("en_proceso");
    expect(veredicto(await terminarTrabajo(jobId, "en_cola", "cancelado", "credencial_invalida"))).toBe("ok");
    expect((await ec.filaEnvio(envioId))?.estado).toBe("sin_respuesta");
    expect(
      veredicto(await correr(backend, { tenantId: X, userId: ux }, "update cliente set archivado_at = now() where id = $1", [c.id])),
    ).toBe("ok");
  });
});

describe("0109 · D-24: archivar el cliente con un envio que un trabajo lleva adelante", () => {
  const archivar = (clienteId: string) =>
    correr(backend, { tenantId: X, userId: ux }, "update cliente set archivado_at = now(), updated_at = now() where id = $1 and archivado_at is null", [
      clienteId,
    ]);

  it.each(["pendiente", "subiendo", "en_proceso"] as const)("con un envio `%s` -> CA409 envio_en_curso y el cliente sigue activo", async (estado) => {
    const c = await ec.cliente(X);
    await ec.envio(X, c, ux, { operacion: "aceptar", estado, numTicket: ticketDe(estado) });
    expect(veredicto(await archivar(c.id))).toBe("CA409:envio_en_curso");
    expect((await admin.query("select archivado_at from cliente where id = $1", [c.id])).rows[0].archivado_at).toBeNull();
  });

  it.each(["incierto", "sin_respuesta", "estado_desconocido", "cancelado", "sin_errores"] as const)(
    "con un envio `%s` (espera al usuario o es final) se archiva",
    async (estado) => {
      const c = await ec.cliente(X);
      await ec.envio(X, c, ux, { operacion: "aceptar", estado, numTicket: ticketDe(estado) });
      expect(veredicto(await archivar(c.id))).toBe("ok");
    },
  );

  it("el envio en curso de otro cliente u otro estudio no bloquea; reactivar no mira envios", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    await ec.envio(X, otro, ux, { operacion: "aceptar", estado: "pendiente" });
    const cy = await ec.cliente(Y);
    await ec.envio(Y, cy, uy, { operacion: "aceptar", estado: "pendiente" });
    expect(veredicto(await archivar(c.id))).toBe("ok");
    expect(
      veredicto(await correr(backend, { tenantId: X, userId: ux }, "update cliente set archivado_at = null where id = $1", [c.id])),
    ).toBe("ok");
  });
});

describe("0109 · D-25: sin aviso intermedio `trabajo_terminado` por los tipos de 032", () => {
  const avisosTrabajo = async (jobId: string) =>
    (await admin.query("select tipo from notificacion where tenant_id = $1 and trabajo_id = $2", [X, jobId])).rows;

  it.each(["sire.reemplazo.enviar", "sire.propuesta.aceptar", "sire.preliminar.registrar", "sire.ticket.consultar"])(
    "%s interactivo termina (completado o error): no deja `trabajo_terminado`",
    async (tipo) => {
      const c = await ec.cliente(X);
      for (const hacia of ["completado", "error"]) {
        const j = await ec.job(X, c, { tipo, estado: "ejecutando", parametros: { envioId: randomUUID() }, creadoPor: ux, prioridad: "interactivo" });
        expect(veredicto(await terminarTrabajo(j, "ejecutando", hacia, hacia === "error" ? "sunat_no_responde" : null))).toBe("ok");
        expect(await avisosTrabajo(j)).toEqual([]);
      }
    },
  );

  it("los demas tipos interactivos siguen avisando (017 sin cambios)", async () => {
    const c = await ec.cliente(X);
    const j = await ec.job(X, c, { tipo: "sire.propuesta.descargar", estado: "ejecutando", parametros: { periodo: "202610" }, creadoPor: ux });
    expect(veredicto(await terminarTrabajo(j, "ejecutando", "completado", null))).toBe("ok");
    expect(await avisosTrabajo(j)).toEqual([{ tipo: "trabajo_terminado" }]);
  });
});

describe("0109 · funciones de los triggers: SECURITY DEFINER acotadas, sin EXECUTE para la app", () => {
  it.each(["public.envio_sire_trabajo_terminado()", "public.envio_sire_cliente_archivar()"])("%s", async (firma) => {
    const f = await infoFuncion(admin, firma).catch(() => undefined);
    expect(f, `falta la funcion ${firma} (0109)`).toBeDefined();
    expect(f?.secdef).toBe(true);
    expect(f?.dueno).toBe("contapp_migrator");
    expect(f?.duenoSuper).toBe(false);
    expect(f?.duenoBypass).toBe(false);
    expect(f?.config.some((c: string) => /^search_path=pg_catalog,\s*pg_temp$/.test(c))).toBe(true);
    expect(await conExecute(admin, firma, ROLES_EXEC)).toEqual([]);
  });
});
