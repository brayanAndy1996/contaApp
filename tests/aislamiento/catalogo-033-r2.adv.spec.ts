// Spec 033 · T18 (ronda adversarial 2): lo corregido en T17 (0092: invisibles en razón social y nota, TRUNCATE del historial) y su
// vecindad: la premisa del límite aceptado H-1 («el cambio de plan queda auditado»), las palancas del super-admin sin factor, el «solo
// inserción» de correccion_confirmacion (D-7), k = 3 con estudios del mismo dueño, `app.tenant_id` tras errores y el contrato de
// `shared` frente a la BD. Estudios, RUC y planes propios (EscenarioCatalogo); llama como `contapp_backend` salvo que se diga.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool, PoolClient } from "pg";
import { crearProveedorGlobalSchema } from "../../packages/shared/src/plataforma/catalogo";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import { cod, deRucs, enSavepoint, EscenarioCatalogo, filas, llamar, SQL, tenantDeSesion } from "./catalogo-global-soporte";
import type { Destino } from "./reglas-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let adm: { id: string; token: Buffer };

beforeAll(async () => {
  admin = abrirAdmin(4);
  app = abrirApp(4);
  ec = new EscenarioCatalogo(admin);
  adm = await ec.administrador();
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
});

const SQL_ASIGNAR = "select * from auth.suscripcion_asignar($1::bytea, $2::uuid, $3::uuid, 0)";
const SQL_PLAN_EDITAR =
  "select * from auth.plan_editar($1::bytea, $2::uuid, $3::text, $4::text, $5::numeric, $6::numeric, $7::int, $8::int, $9::numeric, $10::int, $11::int, $12::jsonb, $13::boolean)";
const celdas = async (...rucs: string[]): Promise<string[]> =>
  deRucs(filas(await llamar(app, SQL.senales, [adm.token])), rucs)
    .map((x) => `${x.ruc}|${x.senal}|${x.n}`)
    .sort();
async function confirman(ruc: string, destino: Destino, estudios: readonly string[]): Promise<void> {
  for (const e of estudios) await ec.confirmacion(e, ruc, destino);
}
/** Argumentos de plan_editar con los valores actuales del plan y otro precio mensual. */
async function editarPlanArgs(token: Buffer, planId: string, precio: string): Promise<unknown[]> {
  const p = (await admin.query("select * from plan where id = $1", [planId])).rows[0];
  return [
    token, p.id, p.codigo, p.nombre, precio, p.precio_anual, p.max_rucs, p.max_usuarios, p.precio_ruc_extra, p.max_rucs_extra,
    p.frecuencia_buzon_min, JSON.stringify(p.features), p.activo,
  ];
}
/** Una sentencia como `rol` (vía el superusuario) en su transacción, siempre revertida; devuelve 'ok' o el SQLSTATE. */
async function comoRol(rol: string, sql: string, values: unknown[] = [], tenantId?: string): Promise<string> {
  const c = await admin.connect();
  try {
    await c.query("BEGIN");
    try {
      await c.query(`SET LOCAL ROLE ${rol}`);
      await c.query("SET LOCAL lock_timeout = '5s'");
      if (tenantId) await c.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
      const r = await c.query(sql, values);
      return `ok:${r.rowCount ?? 0}`;
    } catch (e) {
      return String((e as { code?: string }).code);
    } finally {
      await c.query("ROLLBACK");
    }
  } finally {
    c.release();
  }
}

// =================================================================================================
describe("T18 · premisas del límite aceptado H-1 (spec «Límites aceptados»)", () => {
  it("H-6: las palancas del super-admin sobre la elegibilidad de P-4 (suscripcion_asignar y plan_editar) dejan fila de auditoría con su actor", async () => {
    const x = await ec.estudioCon({ precio: "59.00" });
    const planX = await ec.planDe("59.00");
    const gratis = await ec.planDe("0.00");
    const t0 = (await admin.query("select clock_timestamp() as t")).rows[0].t;
    const auditadas = async (): Promise<number> =>
      Number(
        (await admin.query("select count(*)::int as n from auditoria where usuario_id = $1 and ocurrida_en >= $2", [adm.id, t0]))
          .rows[0].n,
      );
    const resultado: Record<string, unknown> = {};
    // 1) suscripcion_asignar: X a gratuito y de vuelta (H-1, diferenciación).
    resultado["asignar.llamada"] = cod(await llamar(app, SQL_ASIGNAR, [adm.token, x, gratis]));
    resultado["asignar.auditada"] = (await auditadas()) >= 1;
    await llamar(app, SQL_ASIGNAR, [adm.token, x, planX]);
    // 2) plan_editar: un plan de un único estudio a precio 0 saca a ese estudio del conteo igual que (1); la spec no la nombra.
    const antes = await auditadas();
    resultado["plan_editar.llamada"] = cod(await llamar(app, SQL_PLAN_EDITAR, await editarPlanArgs(adm.token, planX, "0.00")));
    resultado["plan_editar.auditada"] = (await auditadas()) > antes;
    await llamar(app, SQL_PLAN_EDITAR, await editarPlanArgs(adm.token, planX, "59.00"));
    expect(resultado, "«el cambio de plan queda auditado» (spec, Límites aceptados) debe ser cierto para aceptar H-1").toEqual({
      "asignar.llamada": "ok",
      "asignar.auditada": true,
      "plan_editar.llamada": "ok",
      "plan_editar.auditada": true,
    });
  });

  // CARACTERIZACIÓN de un límite ACEPTADO (no es un fallo abierto): spec 033 «Límites aceptados (2026-11-29)», H-7, y la nota [029]
  // de docs/specs/ESTADO.md («las funciones previas a 029 (plan, …, suscripcion_asignar, …) aceptan una sesión pendiente; el guard
  // HTTP las cubre»). Documenta el comportamiento actual: en la BD la sesión `pendiente` pasa por las dos palancas de H-1 (y queda
  // auditada con su actor, CA-11), mientras las de 033 la rechazan. Si alguien cierra (o amplía) el límite, esta prueba se pone en
  // rojo a propósito: actualizar antes la spec (Límites aceptados) y la nota [029].
  it("H-7 (límite aceptado, spec «Límites aceptados» y [029]): la sesión `pendiente` del super-admin pasa por suscripcion_asignar y plan_editar en la BD (auditada), pero no por catalogo_* ni catalogo_senales", async () => {
    const x = await ec.estudioCon({ precio: "69.00" });
    const planX = await ec.planDe("69.00");
    const gratis = await ec.planDe("0.00");
    const p = await ec.administrador("pendiente");
    const r: Record<string, string | number> = {};
    // Las dos palancas en una transacción siempre revertida; las filas de auditoría se cuentan dentro de ella.
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      r.asignar = cod(await enSavepoint(c, SQL_ASIGNAR, [p.token, x, gratis]));
      r.plan_editar = cod(await enSavepoint(c, SQL_PLAN_EDITAR, await editarPlanArgs(p.token, gratis, "0.00")));
      await c.query("RESET ROLE");
      const a = await c.query(
        "select accion, count(*)::int as n from auditoria where usuario_id = $1 and tenant_id = $2 group by accion order by accion",
        [p.id, x],
      );
      for (const f of a.rows) r[`auditada.${f.accion}`] = f.n;
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
    r.senales = cod(await llamar(app, SQL.senales, [p.token], { revertir: true }));
    r.crear = cod(await llamar(app, SQL.crear, [p.token, ec.rucNuevo(), null, true, false, null], { revertir: true }));
    r.listar = cod(await llamar(app, SQL.listar, [p.token, null, 10], { revertir: true }));
    expect(r, "límite aceptado H-7 / [029]: si cambia, actualizar spec 033 «Límites aceptados» y ESTADO.md [029]").toEqual({
      asignar: "ok",
      plan_editar: "ok",
      "auditada.plataforma.suscripcion_asignada": 1,
      "auditada.plataforma.plan_editado": 1,
      senales: "42501",
      crear: "42501",
      listar: "42501",
    });
    expect((await admin.query("select plan_id from suscripcion where tenant_id = $1", [x])).rows[0].plan_id, "todo se revirtió").toBe(planX);
  });
});

// =================================================================================================
describe("T18 · solo inserción de correccion_confirmacion (D-7) y del historial (0092, H-5)", () => {
  it("correccion_confirmacion: DELETE, UPDATE, TRUNCATE (también CASCADE) y COPY se rechazan (42501) para los roles de la app y para su dueño", async () => {
    const e = await ec.estudioCon();
    const compra = await ec.correccion(e, ec.rucNuevo(), "R-ISC");
    const r: Record<string, string> = {};
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_auth", "contapp_platform"]) {
      r[`${rol}.delete`] = await comoRol(rol, "delete from public.correccion_confirmacion where compra_id = $1", [compra], e);
      r[`${rol}.update`] = await comoRol(rol, "update public.correccion_confirmacion set senal = 'R-ICB' where compra_id = $1", [compra], e);
      r[`${rol}.truncate`] = await comoRol(rol, "truncate public.correccion_confirmacion", [], e);
      r[`${rol}.copy_to`] = await comoRol(rol, "copy public.correccion_confirmacion to stdout", [], e);
    }
    // Su dueño (contapp_migrator, dueño también de correccion_confirmar y catalogo_senales), con el estudio fijado.
    r["dueno.delete"] = await comoRol("contapp_migrator", "delete from public.correccion_confirmacion where compra_id = $1", [compra], e);
    r["dueno.update"] = await comoRol("contapp_migrator", "update public.correccion_confirmacion set senal = 'R-ICB' where compra_id = $1", [compra], e);
    r["dueno.truncate"] = await comoRol("contapp_migrator", "truncate public.correccion_confirmacion", [], e);
    r["dueno.truncate_cascade"] = await comoRol("contapp_migrator", "truncate public.correccion_confirmacion cascade", [], e);
    expect(await ec.correccionesDe(compra), "la fila sigue ahí (todo se revirtió)").toHaveLength(1);
    const fallos = Object.entries(r).filter(([, v]) => v !== "42501");
    expect(fallos, "D-7: «solo inserción»; 0092 dice que «no aplica» a esta tabla").toEqual([]);
  });

  it("proveedor_global_historial: TRUNCATE … CASCADE, TRUNCATE junto a proveedor_global y UPDATE/DELETE de 0 filas del dueño, y TRUNCATE/DELETE/COPY de los roles de la app -> 42501", async () => {
    const ruc = ec.rucNuevo();
    expect(cod(await llamar(app, SQL.crear, [adm.token, ruc, null, true, false, null]))).toBe("ok");
    const r: Record<string, string> = {};
    r["dueno.truncate_cascade"] = await comoRol("contapp_migrator", "truncate public.proveedor_global_historial cascade");
    r["dueno.truncate_dos"] = await comoRol("contapp_migrator", "truncate public.proveedor_global, public.proveedor_global_historial");
    r["dueno.truncate_restart"] = await comoRol("contapp_migrator", "truncate only public.proveedor_global_historial restart identity");
    r["dueno.delete_0"] = await comoRol("contapp_migrator", "delete from public.proveedor_global_historial where false");
    r["dueno.update_0"] = await comoRol("contapp_migrator", "update public.proveedor_global_historial set accion = accion where false");
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_auth"]) {
      r[`${rol}.truncate`] = await comoRol(rol, "truncate public.proveedor_global_historial");
      r[`${rol}.delete`] = await comoRol(rol, "delete from public.proveedor_global_historial where ruc = $1", [ruc]);
    }
    r["contapp_backend.copy_to"] = await comoRol("contapp_backend", "copy public.proveedor_global_historial to stdout");
    expect(r).toEqual(Object.fromEntries(Object.keys(r).map((k) => [k, "42501"])));
    expect((await ec.historialDe(ruc)).length, "el historial sigue ahí").toBe(1);
  });
});

// =================================================================================================
describe("T18 · k-anonimidad y app.tenant_id (D-4, CA-5, CA-6)", () => {
  // CARACTERIZACIÓN de un límite ACEPTADO (no es un fallo abierto): spec 033 «Límites aceptados (2026-11-29)», H-9 («cuenta
  // estudios, no personas: 3 estudios pagados de un dueño dan n = 3 y destapan su propia señal. Aceptado.»). Modelo de la spec: se
  // cuentan estudios distintos. Documenta el comportamiento actual y se pone en rojo si catalogo_senales pasa a contar personas (o
  // deja de exigir 3 estudios) sin actualizar antes la spec.
  it("H-9 (límite aceptado, spec «Límites aceptados»): k = 3 cuenta estudios, no personas: 3 estudios pagados del MISMO dueño forman la celda (n = 3) y 2 no", async () => {
    const dueno = await ec.ea.cuenta();
    const estudios = [await ec.estudioCon(), await ec.estudioCon(), await ec.estudioCon()];
    for (const e of estudios) await ec.ea.membresia(e, dueno.id, "dueno");
    const ruc = ec.rucNuevo();
    await confirman(ruc, "DGNG", estudios);
    // El umbral sigue siendo de estudios: 2 estudios del mismo dueño no bastan.
    const dos = ec.rucNuevo();
    await confirman(dos, "DGNG", estudios.slice(0, 2));
    // Control: 3 estudios de dueños distintos forman la celda igual.
    const control = ec.rucNuevo();
    const otros = [await ec.estudioCon(), await ec.estudioCon(), await ec.estudioCon()];
    for (const e of otros) await ec.ea.miembro(e, "dueno");
    await confirman(control, "DGNG", otros);
    expect(await celdas(control), "control").toEqual([`${control}|DGNG|3`]);
    expect(await celdas(dos), "2 estudios (un dueño) quedan bajo k = 3").toEqual([]);
    expect(await celdas(ruc), "límite aceptado H-9: si cambia, actualizar spec 033 «Límites aceptados»").toEqual([`${ruc}|DGNG|3`]);
  });

  it("app.tenant_id queda igual tras señales con éxito, con sesión inválida y con un error a mitad del recorrido; la RLS posterior ve solo ese estudio y el orden es fijo", async () => {
    const [a, b, c] = [await ec.estudioCon(), await ec.estudioCon(), await ec.estudioCon()];
    const r1 = ec.rucNuevo();
    const r2 = ec.rucNuevo();
    await confirman(r2, "DNG", [c, b, a]);
    await confirman(r1, "DG", [a, b, c]);
    await ec.correccion(b, r1, "R-ICB");
    await ec.correccion(a, r1, "R-ICB");
    await ec.correccion(c, r1, "R-ICB");
    const cl: PoolClient = await app.connect();
    const vistos: Record<string, string> = {};
    try {
      await cl.query("BEGIN");
      await cl.query("SET LOCAL ROLE contapp_backend");
      await cl.query("select set_config('app.tenant_id', $1, true)", [a]);
      const ok = await enSavepoint(cl, SQL.senales, [adm.token]);
      vistos.ok = await tenantDeSesion(cl);
      const malo = await enSavepoint(cl, SQL.senales, [Buffer.alloc(32, 7)]);
      vistos.malo = await tenantDeSesion(cl);
      // Error a mitad del recorrido: statement_timeout local dentro del SAVEPOINT (corta la función tras fijar otros estudios).
      await cl.query("SAVEPOINT corte");
      await cl.query("SET LOCAL statement_timeout = '15ms'");
      let corte = "ok";
      try {
        await cl.query("select count(*) from public.catalogo_senales($1::bytea), pg_sleep(0.05)", [adm.token]);
      } catch (e) {
        corte = String((e as { code?: string }).code);
      }
      await cl.query("ROLLBACK TO SAVEPOINT corte");
      vistos.corte = await tenantDeSesion(cl);
      const comprasVistas = (await cl.query("select distinct tenant_id from public.compra")).rows.map((x) => x.tenant_id);
      await cl.query("ROLLBACK");
      expect({ malo: cod(malo), corte }).toEqual({ malo: "42501", corte: "57014" });
      expect(vistos).toEqual({ ok: a, malo: a, corte: a });
      expect(comprasVistas, "tras las señales la RLS sigue en el estudio A").toEqual([a]);
      const filasOk = deRucs(filas(ok), [r1, r2]).map((x) => `${x.ruc}|${x.senal}|${x.n}`);
      expect(filasOk, "solo RUC, señal y n, en orden (RUC, señal) y no en el de alta de los estudios").toEqual(
        [`${r1}|DG|3`, `${r1}|R-ICB|3`, `${r2}|DNG|3`].sort(),
      );
    } finally {
      await cl.query("ROLLBACK").catch(() => undefined);
      cl.release();
    }
  });
});

// =================================================================================================
describe("T18 · razón social y nota: contrato de shared frente a auth.catalogo_crear (0092, H-3, H-4)", () => {
  it("shared (crearProveedorGlobalSchema) y la BD dan el mismo veredicto en todo Cc/Cf/Zl/Zp, longitudes en code points, vacío, combinadas, ZWJ, NFC/NFD y solo invisibles", async () => {
    const prohibidos: string[] = [];
    for (let cp = 1; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const ch = String.fromCodePoint(cp);
      if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(ch)) prohibidos.push(ch);
    }
    const hex = (s: string) => [...s].map((x) => `U+${x.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
    const casos: Array<[string, string]> = [
      ...prohibidos.map((ch): [string, string] => [`medio ${hex(ch)}`, `Distribuidora${ch}Andina`]),
      ["vacía", ""],
      ["200 BMP", "Ñ".repeat(200)],
      ["101 astrales (202 unidades UTF-16)", "𝐀".repeat(101)],
      ["200 astrales", "𝐀".repeat(200)],
      ["201 BMP", "a".repeat(201)],
      ["base + 199 combinantes", `a${"́".repeat(199)}`],
      ["emoji con ZWJ (familia)", "Bodega 👨‍👩‍👧"],
      ["ZWNJ en nombre", "Mehr‌dad SAC"],
      ["NFD", "Distribuidora Andina".normalize("NFD") + " Pérez"],
      ["ancho completo (NFKC distinto)", "ＤＩＳＴＲＩＢＵＩＤＯＲＡ"],
      ["solo relleno hangul U+3164", "ㅤ"],
      ["solo U+115F U+1160", "ᅟᅠ"],
      ["solo selectores de variante", "️︎"],
      ["solo espacios", "   "],
      ["solo NBSP e ideográfico", " 　"],
    ];
    const c = await app.connect();
    const divergen: string[] = [];
    const invisiblesAceptados: string[] = [];
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      for (const campo of ["razon", "nota"] as const) {
        for (const [k, v] of casos) {
          const ruc = `20${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
          const razon = campo === "razon" ? v : null;
          const nota = campo === "nota" ? v : null;
          const shared = crearProveedorGlobalSchema.safeParse({ ruc, razonSocial: razon, emisorIsc: true, emisorIcbper: false, nota }).success;
          const r = await enSavepoint(c, SQL.crear, [adm.token, ruc, razon, true, false, nota]);
          const bd = cod(r) === "ok";
          if (!["ok", "22023"].includes(cod(r))) divergen.push(`${campo} ${k}: SQLSTATE ${cod(r)}`);
          else if (shared !== bd) divergen.push(`${campo} ${k}: shared=${shared ? "acepta" : "rechaza"} bd=${bd ? "acepta" : "rechaza"}`);
          if (campo === "razon" && bd && /^[\s\p{Default_Ignorable_Code_Point}]*$/u.test(v)) invisiblesAceptados.push(k);
        }
      }
    } finally {
      await c.query("ROLLBACK").catch(() => undefined); // nada queda en el catálogo
      c.release();
    }
    expect.soft(divergen, "el formulario y la API (shared) deben decir lo mismo que la BD").toEqual([]);
    expect.soft(invisiblesAceptados, "una razón social sin ningún carácter visible se ve vacía en la pantalla y en el historial").toEqual([]);
  });
});

// =================================================================================================
describe("T20 · CA-11 (H-6): auditoría de suscripcion_asignar y plan_editar (0093)", () => {
  it("CA-11: fila por estudio con el actor de la sesión (no el app.user_id del llamador), estudio y plan, sin secretos; sesión inválida o de estudio no audita; la fila va en la transacción de la llamada y se revierte con ella; el contexto se restaura", async () => {
    const planA = await ec.planDe("79.00");
    const planB = await ec.planDe("89.00");
    const [x, y] = [await ec.estudioCon({ precio: "79.00" }), await ec.estudioCon({ precio: "79.00" })];
    const z = await ec.estudioCon({ precio: "89.00" });
    const ajeno = await ec.ea.cuenta();
    const codigoDe = async (id: string): Promise<string> => (await admin.query("select codigo from plan where id = $1", [id])).rows[0].codigo;
    const [codA, codB] = [await codigoDe(planA), await codigoDe(planB)];
    const auditoria = async (): Promise<any[]> =>
      (
        await admin.query(
          `select tenant_id, accion, actor_tipo, usuario_id, trabajo_id, cliente_id, entidad, entidad_id, datos from auditoria
            where tenant_id = any($1::uuid[]) and accion in ('plataforma.suscripcion_asignada', 'plataforma.plan_editado')
            order by accion, tenant_id`,
          [[x, y, z]],
        )
      ).rows;
    const planDe = async (t: string): Promise<string> => (await admin.query("select plan_id from suscripcion where tenant_id = $1", [t])).rows[0].plan_id;

    // 1) Sesiones que no son de plataforma: 42501 y ninguna fila.
    const r: Record<string, string> = {};
    for (const [k, token] of [["invalida", Buffer.alloc(32, 9)], ["estudio", await ec.sesionDeEstudio()]] as const) {
      r[`${k}.asignar`] = cod(await llamar(app, SQL_ASIGNAR, [token, x, planB]));
      r[`${k}.plan_editar`] = cod(await llamar(app, SQL_PLAN_EDITAR, await editarPlanArgs(token, planA, "79.00")));
    }
    // 2) Fallos y reversiones: la fila no sobrevive a la llamada.
    r["falla_misma_sentencia"] = cod(await llamar(app, "select s.tenant_id, 1/0 from auth.suscripcion_asignar($1::bytea, $2::uuid, $3::uuid, 0) s", [adm.token, x, planB]));
    r["revertida"] = cod(await llamar(app, SQL_ASIGNAR, [adm.token, x, planB], { revertir: true }));
    r["plan_editar_revertida"] = cod(await llamar(app, SQL_PLAN_EDITAR, await editarPlanArgs(adm.token, planA, "79.00"), { revertir: true }));
    const dup = await editarPlanArgs(adm.token, planA, "79.00");
    dup[2] = codB; // código de otro plan: falla el UPDATE antes de auditar
    r["plan_editar_duplicado"] = cod(await llamar(app, SQL_PLAN_EDITAR, dup));
    expect(r).toEqual({
      "invalida.asignar": "42501",
      "invalida.plan_editar": "42501",
      "estudio.asignar": "42501",
      "estudio.plan_editar": "42501",
      falla_misma_sentencia: "22012",
      revertida: "ok",
      plan_editar_revertida: "ok",
      plan_editar_duplicado: "23505",
    });
    expect(await auditoria(), "ni sesión ajena ni llamada revertida dejan fila").toEqual([]);
    expect([await planDe(x), await codigoDe(planA)], "nada cambió").toEqual([planA, codA]);

    // 3) Llamadas válidas en una transacción con app.tenant_id = z y app.user_id = otra cuenta: la fila no se ve fuera antes del COMMIT.
    const c = await app.connect();
    const ctx: Record<string, unknown> = {};
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      await c.query("select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)", [z, ajeno.id]);
      ctx.asignar = cod(await enSavepoint(c, SQL_ASIGNAR, [adm.token, x, planB]));
      ctx.plan_editar = cod(await enSavepoint(c, SQL_PLAN_EDITAR, await editarPlanArgs(adm.token, planB, "89.00")));
      ctx.tenant = await tenantDeSesion(c);
      ctx.usuario = (await c.query("select current_setting('app.user_id', true) as u")).rows[0].u;
      ctx.fuera_antes_commit = (await auditoria()).length;
      await c.query("COMMIT");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
    expect(ctx).toEqual({ asignar: "ok", plan_editar: "ok", tenant: z, usuario: ajeno.id, fuera_antes_commit: 0 });
    const suscripcionX = (await admin.query("select id from suscripcion where tenant_id = $1", [x])).rows[0].id;
    const comun = { actor_tipo: "usuario", usuario_id: adm.id, trabajo_id: null, cliente_id: null };
    expect(await auditoria(), "asignar: 1 fila en X; plan_editar(B): 1 fila por estudio suscrito a B (X y Z), ninguna en Y (plan A)").toEqual([
      ...[x, z].sort().map((t) => ({
        ...comun, tenant_id: t, accion: "plataforma.plan_editado", entidad: "plan", entidad_id: planB,
        datos: { plan_id: planB, plan_codigo: codB, plan_codigo_anterior: codB },
      })),
      {
        ...comun, tenant_id: x, accion: "plataforma.suscripcion_asignada", entidad: "suscripcion", entidad_id: suscripcionX,
        datos: { plan_id: planB, plan_codigo: codB, plan_anterior_id: planA, plan_anterior_codigo: codA },
      },
    ]);
    const texto = JSON.stringify(await auditoria());
    expect(texto.includes(adm.token.toString("hex")) || /precio|nombre|razon|token|secret/i.test(texto), "sin secretos ni precios").toBe(false);
  });
});
