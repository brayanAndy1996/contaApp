// Spec 036 (T3): pruebas de BD de `auth.estudios_listar` (migracion 0094; CA-1, CA-3, CA-4, CA-5, CA-8 funcion, D-1, D-3, D-6, P-1, P-2, P-5)
// y de la auxiliar `public.estudio_uso_plataforma(uuid)` (Decision T2, aprobada por el usuario 2026-11-29). Son pruebas de verificacion
// de una implementacion que ya existe.
//
// Contrato verificado:
//   auth.estudios_listar(p_token_hash bytea) -> (id, nombre, plan_codigo, plan_nombre, estado, rucs_usados, max_rucs, max_rucs_extra,
//     rucs_extra_contratados, usuarios_activos, max_usuarios, ultimo_uso, prueba_vence_en, escritura_sire [T22d]); STABLE SECURITY DEFINER de contapp_auth,
//     EXECUTE solo contapp_backend; sesion viva con alta en admin_plataforma y factor <> 'pendiente' (si no, 42501 `permiso_denegado`);
//     orden por nombre e id; sin precios ni datos de clientes o personas.
//   public.estudio_uso_plataforma(p_tenant uuid) -> (rucs_usados int, ultima_auditoria timestamptz); SECURITY DEFINER de contapp_migrator,
//     EXECUTE solo contapp_auth; cuenta clientes con archivado_at IS NULL y toma el maximo de auditoria con usuario_id IS NOT NULL y
//     accion fuera de `plataforma.%`; p_tenant nulo -> 22023; deja `app.tenant_id` como estaba.
// Cada prueba crea sus propios planes, estudios, cuentas y sesiones con el superusuario (EscenarioPlanes) y los borra al final; el listado
// devuelve TODOS los estudios de la BD, asi que cada comprobacion filtra por los ids propios. Datos sinteticos.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  cod,
  conExecute,
  enSavepoint,
  filas,
  infoFuncion,
  llamar,
  ROLES_APP,
  tenantDeSesion,
  textoError,
} from "./catalogo-global-soporte";
import { EscenarioPlanes, type PlanPrueba } from "./planes-soporte";

const FIRMA_LISTAR = "auth.estudios_listar(bytea)";
const FIRMA_USO = "public.estudio_uso_plataforma(uuid)";
const SQL_LISTAR = "select * from auth.estudios_listar($1::bytea)";
const SQL_USO = "select * from public.estudio_uso_plataforma($1::uuid)";

// Ajuste de 032 (T22d, D-35): la bandera de escritura SIRE es un booleano, no un dato de personas, precios ni RUC.
const CLAVES_LISTAR = [
  "escritura_sire",
  "estado",
  "id",
  "max_rucs",
  "max_rucs_extra",
  "max_usuarios",
  "nombre",
  "plan_codigo",
  "plan_nombre",
  "prueba_vence_en",
  "rucs_extra_contratados",
  "rucs_usados",
  "ultimo_uso",
  "usuarios_activos",
].sort();

type Factor = "sin_factor" | "verificado" | "pendiente";

let admin: Pool;
let app: Pool;
let ep: EscenarioPlanes;
let adm: { id: string; token: Buffer };

beforeAll(async () => {
  admin = abrirAdmin(6);
  app = abrirApp(6);
  ep = new EscenarioPlanes(admin);
  const a = await ep.administrador();
  adm = { id: a.usuario.id, token: a.sesion };
});
afterAll(async () => {
  await ep?.limpiar();
  await app?.end();
  await admin?.end();
});

// ---- Ayudas --------------------------------------------------------------------------------------------------------------------
const listar = (t: Buffer = adm.token) => llamar(app, SQL_LISTAR, [t]);
// `contapp_app` (el login del pool `app`) solo puede hacer SET ROLE a contapp_backend: el resto de roles se prueba con el superusuario
// (`admin`), que si puede adoptarlos. Asi un 42501 es de verdad el EXECUTE de la funcion y no un SET ROLE rechazado.
const uso = (tenant: string | null, rol = "contapp_auth") => llamar(admin, SQL_USO, [tenant], { rol });

/** La fila del estudio en el listado del super-admin (los demas estudios de la BD no importan). */
async function fila(id: string, t: Buffer = adm.token) {
  const f = filas(await listar(t)).find((x) => x.id === id);
  expect(f, "el estudio esta en el listado").toBeDefined();
  return f as Record<string, unknown>;
}

const iso = (d: unknown): string | null => (d === null ? null : (d as Date).toISOString());

/** Sesion viva de una cuenta con el factor dado (las `pendiente` viven 5 minutos, como las de 029). */
async function sesionCon(usuarioId: string, factor: Factor, tenantActivo: string | null = null): Promise<Buffer> {
  const token = await ep.ea.esc.sesion(usuarioId, tenantActivo);
  await admin.query(
    `update auth.sesion set factor = $2,
            expira_absoluta = case when $2 = 'pendiente' then now() + interval '5 minutes' else expira_absoluta end
      where token_hash = $1`,
    [token, factor],
  );
  return token;
}

/** Administrador de plataforma nuevo con una sesion del factor dado. */
async function administradorCon(factor: Factor): Promise<Buffer> {
  const a = await ep.administrador();
  await admin.query("update auth.sesion set factor = $2 where token_hash = $1", [a.sesion, factor]);
  if (factor === "pendiente")
    await admin.query("update auth.sesion set expira_absoluta = now() + interval '5 minutes' where token_hash = $1", [a.sesion]);
  return a.sesion;
}

interface OpcionesEstudio {
  plan?: PlanPrueba | null;
  estado?: "prueba" | "activa";
  rucsExtra?: number;
  /** Clientes activos y archivados. */
  clientes?: number;
  archivados?: number;
  /** Membresias activas (la primera es Dueño), desactivadas, invitaciones vigentes y vencidas. */
  activos?: number;
  desactivados?: number;
  pendientes?: number;
  vencidas?: number;
}

/** Estudio con la suscripcion, los clientes, las membresias y las invitaciones pedidas (el superusuario salta RLS y grants). */
async function estudio(o: OpcionesEstudio = {}) {
  const x = await ep.ea.estudio();
  if (o.plan) await ep.suscribir(x.id, o.plan.id, { estado: o.estado ?? "activa", rucsExtra: o.rucsExtra ?? 0 });
  const total = (o.clientes ?? 0) + (o.archivados ?? 0);
  for (let i = 0; i < total; i++) {
    const id = await ep.ea.cliente(x.id);
    if (i >= (o.clientes ?? 0)) await admin.query("update cliente set archivado_at = now() where id = $1", [id]);
  }
  const miembros: { id: string }[] = [];
  for (let i = 0; i < (o.activos ?? 0); i++) miembros.push(await ep.ea.miembro(x.id, i === 0 ? "dueno" : "contador"));
  for (let i = 0; i < (o.desactivados ?? 0); i++) await ep.ea.miembro(x.id, "contador", { desactivada: true });
  const invitador = miembros[0]?.id ?? (await ep.ea.cuenta()).id;
  for (let i = 0; i < (o.pendientes ?? 0); i++) await ep.ea.invitacion(x.id, { invitadoPor: invitador });
  for (let i = 0; i < (o.vencidas ?? 0); i++) await ep.ea.invitacion(x.id, { invitadoPor: invitador, vencida: true });
  return { ...x, miembros };
}

/** Quita lo que los disparadores de captura sembraron en `auditoria` y en `auth.sesion` del estudio, para partir de «sin actividad». */
async function sinActividad(tenantId: string): Promise<void> {
  const c = await admin.connect();
  try {
    await c.query("SET session_replication_role = replica"); // `auditoria` es de solo agregado: solo `replica` salta sus disparadores
    await c.query("delete from auditoria where tenant_id = $1", [tenantId]);
    await c.query("delete from auth.sesion where tenant_activo = $1", [tenantId]);
  } finally {
    c.release(true);
  }
}

type Actor = "usuario" | "trabajo_de_persona" | "trabajo_del_sistema" | "sistema";
/** Fila de auditoria del estudio con la hora y el actor dados (insertada con el superusuario). */
async function auditar(
  tenantId: string,
  cuando: string,
  actor: Actor,
  o: { accion?: string; usuarioId?: string } = {},
): Promise<void> {
  const accion = o.accion ?? "cliente.creado";
  const persona = actor === "usuario" || actor === "trabajo_de_persona";
  const usuarioId = persona ? (o.usuarioId ?? (await ep.ea.cuenta()).id) : null;
  const tipo = actor === "usuario" ? "usuario" : actor === "sistema" ? "sistema" : "trabajo";
  await admin.query(
    `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, usuario_id, trabajo_id, accion, entidad)
     values ($1, $2::timestamptz, $3, $4, $5, $6, 'cliente')`,
    [tenantId, cuando, tipo, usuarioId, tipo === "trabajo" ? randomUUID() : null, accion],
  );
}

/**
 * Sesion de un miembro del estudio con `ultimo_uso` fijo. Insertar la sesion dispara la captura `sesion.ingreso` (auditoria de la
 * persona, hora actual), que SI cuenta como uso; se borra para que el unico uso del estudio sea el de la sesion.
 */
async function sesionDeEstudio(tenantId: string, cuando: string): Promise<void> {
  const u = await ep.ea.miembro(tenantId, "contador");
  const t = await sesionCon(u.id, "sin_factor", tenantId);
  await admin.query("update auth.sesion set ultimo_uso = $2::timestamptz where token_hash = $1", [t, cuando]);
  const c = await admin.connect();
  try {
    await c.query("SET session_replication_role = replica");
    await c.query("delete from auditoria where tenant_id = $1 and accion = 'sesion.ingreso'", [tenantId]);
  } finally {
    c.release(true);
  }
}

// =================================================================================================
describe("auth.estudios_listar · conteos y limites (CA-1, CA-3, D-1, D-6, P-2)", () => {
  it("CA-1: 3 clientes activos + 1 archivado, 2 miembros activos + 1 desactivado + 1 invitacion => 3 y 2; el otro estudio, sus propios conteos", async () => {
    const pA = await ep.plan({ maxRucs: 20, maxUsuarios: 3, maxRucsExtra: 4 });
    const pB = await ep.plan({ maxRucs: 20, maxUsuarios: null, maxRucsExtra: 0 });
    const a = await estudio({
      plan: pA, estado: "prueba", rucsExtra: 2, clientes: 3, archivados: 1, activos: 2, desactivados: 1, pendientes: 1, vencidas: 1,
    });
    const b = await estudio({ plan: pB, estado: "activa", clientes: 1, archivados: 2, activos: 1, desactivados: 2 });
    await sinActividad(a.id);
    await sinActividad(b.id);
    const rows = filas(await listar());
    expect(rows.find((f) => f.id === a.id)).toEqual({
      id: a.id,
      nombre: a.nombre,
      plan_codigo: pA.codigo,
      plan_nombre: `Plan T1 ${pA.codigo}`,
      estado: "prueba",
      rucs_usados: 3,
      max_rucs: 20,
      max_rucs_extra: 4,
      rucs_extra_contratados: 2,
      usuarios_activos: 2,
      max_usuarios: 3,
      ultimo_uso: null,
      prueba_vence_en: expect.any(Date),
      escritura_sire: false,
    });
    expect(rows.find((f) => f.id === b.id)).toEqual({
      id: b.id,
      nombre: b.nombre,
      plan_codigo: pB.codigo,
      plan_nombre: `Plan T1 ${pB.codigo}`,
      estado: "activa",
      rucs_usados: 1,
      max_rucs: 20,
      max_rucs_extra: 0,
      rucs_extra_contratados: 0,
      usuarios_activos: 1,
      max_usuarios: null,
      ultimo_uso: null,
      prueba_vence_en: null,
      escritura_sire: false,
    });
  });

  it("los conteos son los de las tablas de cada estudio: archivar un cliente o desactivar una membresia los baja, reactivarlos los sube", async () => {
    const p = await ep.plan();
    const x = await estudio({ plan: p, clientes: 2, activos: 2 });
    expect(await fila(x.id)).toMatchObject({ rucs_usados: 2, usuarios_activos: 2 });
    const [cliente] = (await admin.query("select id from cliente where tenant_id = $1 order by id", [x.id])).rows;
    await admin.query("update cliente set archivado_at = now() where id = $1", [cliente.id]);
    await admin.query("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [x.id, x.miembros[1].id]);
    expect(await fila(x.id)).toMatchObject({ rucs_usados: 1, usuarios_activos: 1 });
    await admin.query("update cliente set archivado_at = null where id = $1", [cliente.id]);
    await admin.query("update membresia set desactivada_en = null where tenant_id = $1 and usuario_id = $2", [x.id, x.miembros[1].id]);
    expect(await fila(x.id)).toMatchObject({ rucs_usados: 2, usuarios_activos: 2 });
  });

  it("CA-3: un estudio sin suscripcion sale con plan, estado, limites y extra contratados nulos y los conteos reales", async () => {
    const x = await estudio({ plan: null, clientes: 2, archivados: 1, activos: 1, desactivados: 1 });
    await sinActividad(x.id);
    expect(await fila(x.id)).toEqual({
      id: x.id,
      nombre: x.nombre,
      plan_codigo: null,
      plan_nombre: null,
      estado: null,
      rucs_usados: 2,
      max_rucs: null,
      max_rucs_extra: null,
      rucs_extra_contratados: null,
      usuarios_activos: 1,
      max_usuarios: null,
      ultimo_uso: null,
      prueba_vence_en: null,
      escritura_sire: false,
    });
  });

  it("estudio sin plan, sin clientes y sin miembros: conteos 0 (no nulos) y el resto nulo", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    expect(await fila(x.id)).toEqual({
      id: x.id,
      nombre: x.nombre,
      plan_codigo: null,
      plan_nombre: null,
      estado: null,
      rucs_usados: 0,
      max_rucs: null,
      max_rucs_extra: null,
      rucs_extra_contratados: null,
      usuarios_activos: 0,
      max_usuarios: null,
      ultimo_uso: null,
      prueba_vence_en: null,
      escritura_sire: false,
    });
  });

  // Ajuste de 032 (T22d, D-35): la bandera de escritura SIRE es un booleano, no un dato de personas, precios ni RUC.
  it("D-6: cada fila tiene exactamente las 14 claves (sin precios, RUC, razon social, correos ni nombres de personas), con y sin plan", async () => {
    const p = await ep.plan({ precioMensual: "123.45", precioAnual: "999.99", precioRucExtra: "7.77" });
    const con = await estudio({ plan: p, clientes: 1, activos: 1 });
    const sin = await estudio({ clientes: 1, activos: 1 });
    const rows = filas(await listar());
    for (const x of [con, sin]) expect(Object.keys(rows.find((f) => f.id === x.id)!).sort()).toEqual(CLAVES_LISTAR);
    const texto = JSON.stringify(rows.filter((f) => f.id === con.id || f.id === sin.id));
    for (const prohibido of ["123.45", "999.99", "7.77", "precio", "ruc\"", "razon", "email", "correo"])
      expect(texto, prohibido).not.toContain(prohibido);
  });

  it("P-5: ordena por nombre y, a igual nombre, por id; incluye a todos los estudios", async () => {
    const x1 = await estudio();
    const x2 = await estudio();
    const x3 = await estudio();
    // Dos estudios con el MISMO nombre: el desempate es el id.
    await admin.query("update tenant set nombre = $2 where id = any($1::uuid[])", [[x2.id, x3.id], `Estudio T3 igual ${ep.marca}`]);
    const esperado = (await admin.query("select id from tenant order by nombre, id")).rows.map((r) => r.id as string);
    const obtenido = filas(await listar()).map((f) => f.id as string);
    expect(obtenido).toEqual(esperado);
    for (const x of [x1, x2, x3]) expect(obtenido).toContain(x.id);
    const ids = [x2.id, x3.id].sort();
    expect(obtenido.filter((i) => ids.includes(i))).toEqual(ids);
  });

  it("es una lectura: llamarla no cambia sesiones, clientes ni auditoria", async () => {
    const x = await estudio({ plan: await ep.plan(), clientes: 1, activos: 1 });
    const huella = async () =>
      JSON.stringify([
        (await admin.query("select count(*)::int n, max(ultimo_uso) u from auth.sesion where token_hash = $1", [adm.token])).rows,
        (await admin.query("select count(*)::int n from auditoria where tenant_id = $1", [x.id])).rows,
        (await admin.query("select count(*)::int n from cliente where tenant_id = $1", [x.id])).rows,
      ]);
    const antes = await huella();
    await fila(x.id);
    expect(await huella()).toEqual(antes);
  });
});

// =================================================================================================
describe("auth.estudios_listar · ultimo_uso (CA-4, P-1)", () => {
  const T1 = "2026-02-01T10:00:00.000Z";
  const T2 = "2026-02-02T10:00:00.000Z";
  const T3 = "2026-02-03T10:00:00.000Z";
  const T4 = "2026-02-04T10:00:00.000Z";

  it("sin actividad es null (CA-4)", async () => {
    const x = await estudio({ clientes: 1, activos: 1 });
    await sinActividad(x.id);
    expect((await fila(x.id)).ultimo_uso).toBeNull();
  });

  it("solo sesion: el maximo de `ultimo_uso` de las sesiones con ese `tenant_activo`", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await sesionDeEstudio(x.id, T1);
    await sesionDeEstudio(x.id, T2);
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T2);
  });

  it("solo auditoria de una persona: la hora de la fila mas reciente", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await auditar(x.id, T1, "usuario");
    await auditar(x.id, T3, "usuario");
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T3);
  });

  it("sesion y auditoria: gana la mas reciente de las dos, en un sentido y en el otro", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await sesionDeEstudio(x.id, T1);
    await auditar(x.id, T2, "usuario");
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T2);
    await sesionDeEstudio(x.id, T3);
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T3);
  });

  it("una sesion de OTRO estudio, sin `tenant_activo` o del propio super-admin no mueve el ultimo uso", async () => {
    const x = await estudio();
    const otro = await estudio();
    await sinActividad(x.id);
    await sinActividad(otro.id);
    await sesionDeEstudio(otro.id, T4);
    await auditar(otro.id, T4, "usuario");
    const u = await ep.ea.miembro(x.id, "contador");
    const sinEstudio = await sesionCon(u.id, "sin_factor", null);
    await admin.query("update auth.sesion set ultimo_uso = $2::timestamptz where token_hash = $1", [sinEstudio, T4]);
    expect((await fila(x.id)).ultimo_uso).toBeNull();
    expect(iso((await fila(otro.id)).ultimo_uso)).toBe(T4);
  });

  it("una fila `plataforma.*` (la del super-admin) NO mueve el ultimo uso", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await auditar(x.id, T1, "usuario");
    await auditar(x.id, T4, "usuario", { accion: "plataforma.suscripcion_asignada", usuarioId: adm.id });
    await auditar(x.id, T3, "usuario", { accion: "plataforma.plan_editado", usuarioId: adm.id });
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T1);
  });

  it("solo filas `plataforma.*`: sigue en null", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await auditar(x.id, T2, "usuario", { accion: "plataforma.suscripcion_asignada", usuarioId: adm.id });
    expect((await fila(x.id)).ultimo_uso).toBeNull();
  });

  it("un trabajo del sistema (actor `trabajo`, usuario_id nulo) NO cuenta como uso; una fila `sistema` tampoco", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await auditar(x.id, T4, "trabajo_del_sistema");
    await auditar(x.id, T4, "sistema");
    expect((await fila(x.id)).ultimo_uso).toBeNull();
    await auditar(x.id, T1, "usuario");
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T1);
  });

  it("un trabajo lanzado por una persona (actor `trabajo` con usuario_id) SI cuenta como uso", async () => {
    const x = await estudio();
    await sinActividad(x.id);
    await auditar(x.id, T1, "usuario");
    await auditar(x.id, T3, "trabajo_de_persona");
    await auditar(x.id, T4, "trabajo_del_sistema");
    expect(iso((await fila(x.id)).ultimo_uso)).toBe(T3);
  });
});

// =================================================================================================
describe("auth.estudios_listar · acceso (CA-5, D-3)", () => {
  const sinEfectos = async (nombre: string, t: Buffer) => {
    const r = await listar(t);
    expect(cod(r), nombre).toBe("42501");
    expect(r.ok ? "" : r.message, `${nombre}: mensaje fijo`).toBe("permiso_denegado");
    expect(textoError(r), `${nombre}: no delata datos`).not.toMatch(/estudio t2|plan t1|cliente|@/i);
  };

  it("un token desconocido da 42501 `permiso_denegado`", async () => {
    await sinEfectos("token desconocido", Buffer.alloc(32, 7));
  });

  it("la sesion viva del Dueño de un estudio (sin alta en admin_plataforma) da 42501", async () => {
    const x = await estudio({ activos: 1 });
    await sinEfectos("Dueño", await sesionCon(x.miembros[0].id, "verificado", x.id));
    await sinEfectos("Dueño sin_factor", await sesionCon(x.miembros[0].id, "sin_factor", x.id));
  });

  it("un administrador cuya alta se retiro, con sesion revocada o inactiva mas de 2 horas, da 42501", async () => {
    const a1 = await ep.administrador();
    await admin.query("update auth.sesion set revocada_en = now() where token_hash = $1", [a1.sesion]);
    await sinEfectos("revocada", a1.sesion);
    const a2 = await ep.administrador();
    await admin.query("update auth.sesion set ultimo_uso = now() - interval '3 hours' where token_hash = $1", [a2.sesion]);
    await sinEfectos("inactiva", a2.sesion);
    const a3 = await ep.administrador();
    await admin.query("delete from admin_plataforma where usuario_id = $1", [a3.usuario.id]);
    await sinEfectos("alta retirada", a3.sesion);
  });

  it("D-3: la sesion `pendiente` del super-admin (sin el segundo factor) da 42501; `sin_factor` y `verificado` si listan", async () => {
    await sinEfectos("pendiente", await administradorCon("pendiente"));
    for (const f of ["sin_factor", "verificado"] as const) {
      const t = await administradorCon(f);
      expect(cod(await listar(t)), f).toBe("ok");
    }
  });

  it("los demas roles de la app no la ejecutan (42501), ni con un token valido", async () => {
    // contapp_auth es el dueño de la funcion: la ejecuta siempre.
    for (const rol of ROLES_APP.filter((r) => r !== "contapp_backend" && r !== "contapp_auth")) {
      const r = await llamar(admin, SQL_LISTAR, [adm.token], { rol });
      expect(cod(r), rol).toBe("42501");
      expect(r.ok ? "" : r.message, rol).toMatch(/permission denied for (function estudios_listar|schema auth)/);
    }
  });

  it("ACL: dueño contapp_auth, SECURITY DEFINER, search_path fijo, EXECUTE solo contapp_backend (sin PUBLIC)", async () => {
    const i = await infoFuncion(admin, FIRMA_LISTAR);
    expect(i.secdef).toBe(true);
    expect(i.dueno).toBe("contapp_auth");
    expect(i.duenoSuper).toBe(false);
    expect(i.duenoBypass).toBe(false);
    expect(i.config.some((c: string) => /^search_path=/.test(c))).toBe(true);
    // El dueño (contapp_auth) la ejecuta siempre: se excluye de la lista.
    expect(await conExecute(admin, FIRMA_LISTAR, ROLES_APP.filter((r) => r !== "contapp_auth"))).toEqual(["contapp_backend"]);
  });

  it("deja `app.tenant_id` como estaba (con un estudio fijado y sin ninguno), tambien en la misma transaccion", async () => {
    const x = await estudio({ plan: await ep.plan(), clientes: 1, activos: 1 });
    const otro = await estudio({ clientes: 2 });
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      const sin = await tenantDeSesion(c);
      expect((await c.query(SQL_LISTAR, [adm.token])).rows.length).toBeGreaterThan(0);
      expect(await tenantDeSesion(c), "sin estudio fijado").toBe(sin);
      await c.query("select set_config('app.tenant_id', $1, true)", [x.id]);
      const f = (await c.query(SQL_LISTAR, [adm.token])).rows.find((r) => r.id === otro.id);
      expect(f.rucs_usados).toBe(2);
      expect(await tenantDeSesion(c), "con estudio fijado").toBe(x.id);
      // Dos llamadas seguidas y una rechazada dentro de un savepoint.
      await c.query(SQL_LISTAR, [adm.token]);
      expect((await enSavepoint(c, SQL_LISTAR, [Buffer.alloc(32, 5)])).ok).toBe(false);
      expect(await tenantDeSesion(c), "tras un rechazo").toBe(x.id);
      await c.query("ROLLBACK");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });
});

// =================================================================================================
describe("public.estudio_uso_plataforma (Decision T2)", () => {
  const T1 = "2026-03-01T10:00:00.000Z";
  const T2 = "2026-03-02T10:00:00.000Z";
  const T3 = "2026-03-03T10:00:00.000Z";
  const T4 = "2026-03-04T10:00:00.000Z";
  const T5 = "2026-03-05T10:00:00.000Z";

  it("devuelve una sola fila con EXACTAMENTE dos columnas (rucs_usados, ultima_auditoria): ni RUC, ni razon social, ni filas", async () => {
    const x = await estudio({ clientes: 2, archivados: 1 });
    await sinActividad(x.id);
    await auditar(x.id, T1, "usuario");
    const r = await uso(x.id);
    const rows = filas(r);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0])).toEqual(["rucs_usados", "ultima_auditoria"]);
    expect(rows[0].rucs_usados).toBe(2);
    expect(iso(rows[0].ultima_auditoria)).toBe(T1);
    // Ningun dato de cliente viaja en la respuesta.
    const ruc = (await admin.query("select ruc, razon_social from cliente where tenant_id = $1", [x.id])).rows;
    for (const c of ruc) expect(JSON.stringify(rows)).not.toContain(c.ruc as string);
  });

  it("cuenta solo clientes con archivado_at nulo, del estudio pedido (no mezcla estudios) y devuelve 0 y null sin actividad", async () => {
    const a = await estudio({ clientes: 3, archivados: 2 });
    const b = await estudio({ clientes: 1, archivados: 4 });
    const vacio = await estudio({ activos: 2, desactivados: 1, pendientes: 1 });
    await Promise.all([a, b, vacio].map((x) => sinActividad(x.id)));
    expect(filas(await uso(a.id))[0]).toEqual({ rucs_usados: 3, ultima_auditoria: null });
    expect(filas(await uso(b.id))[0]).toEqual({ rucs_usados: 1, ultima_auditoria: null });
    // Las membresias (activas, desactivadas) y las invitaciones no son clientes.
    expect(filas(await uso(vacio.id))[0]).toEqual({ rucs_usados: 0, ultima_auditoria: null });
    // Un estudio que no existe: sin filas que contar.
    expect(filas(await uso(randomUUID()))[0]).toEqual({ rucs_usados: 0, ultima_auditoria: null });
  });

  it("la auditoria de otro estudio no se mezcla y el maximo cuenta solo filas de persona fuera de `plataforma.*`", async () => {
    const a = await estudio();
    const b = await estudio();
    await Promise.all([a, b].map((x) => sinActividad(x.id)));
    await auditar(b.id, T5, "usuario");
    expect(filas(await uso(a.id))[0].ultima_auditoria).toBeNull();
    await auditar(a.id, T1, "usuario");
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria)).toBe(T1);
    await auditar(a.id, T5, "usuario", { accion: "plataforma.plan_editado", usuarioId: adm.id });
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria), "plataforma.* no cuenta").toBe(T1);
    await auditar(a.id, T5, "sistema");
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria), "sistema no cuenta").toBe(T1);
    await auditar(a.id, T4, "trabajo_del_sistema");
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria), "un trabajo del sistema no cuenta").toBe(T1);
    await auditar(a.id, T3, "trabajo_de_persona");
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria), "un trabajo lanzado por una persona si").toBe(T3);
    await auditar(a.id, T2, "usuario");
    expect(iso(filas(await uso(a.id))[0].ultima_auditoria), "el maximo, no la ultima insertada").toBe(T3);
  });

  it("los demas roles de la app reciben 42501 (permission denied for function), tambien con un estudio valido", async () => {
    const x = await estudio({ clientes: 1 });
    for (const rol of ROLES_APP.filter((r) => r !== "contapp_auth")) {
      const r = await uso(x.id, rol);
      expect(cod(r), rol).toBe("42501");
      expect(r.ok ? "" : r.message, rol).toMatch(/permission denied for function estudio_uso_plataforma/);
    }
  });

  it("ACL: dueño contapp_migrator (sin BYPASSRLS ni superusuario), SECURITY DEFINER, search_path fijo, EXECUTE solo contapp_auth", async () => {
    const i = await infoFuncion(admin, FIRMA_USO);
    expect(i.secdef).toBe(true);
    expect(i.dueno).toBe("contapp_migrator");
    expect(i.duenoSuper).toBe(false);
    expect(i.duenoBypass).toBe(false);
    expect(i.config.some((c: string) => /^search_path=/.test(c))).toBe(true);
    expect(await conExecute(admin, FIRMA_USO, ROLES_APP)).toEqual(["contapp_auth"]);
  });

  it("contapp_auth sigue SIN leer `cliente` ni `auditoria` (el unico privilegio nuevo es el EXECUTE)", async () => {
    for (const tabla of ["cliente", "auditoria"]) {
      const r = await llamar(admin, `select count(*) from public.${tabla}`, [], { rol: "contapp_auth" });
      expect(cod(r), tabla).toBe("42501");
    }
  });

  it("`app.tenant_id` queda igual antes y despues en la misma transaccion: sin valor previo, con otro estudio y tras un error", async () => {
    const a = await estudio({ clientes: 2 });
    const b = await estudio({ clientes: 5 });
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_auth");
      const previo = await tenantDeSesion(c);
      expect((await c.query(SQL_USO, [a.id])).rows[0].rucs_usados).toBe(2);
      expect(await tenantDeSesion(c), "sin valor previo").toBe(previo);
      await c.query("select set_config('app.tenant_id', $1, true)", [a.id]);
      // Con OTRO estudio fijado, cuenta el pedido (la RLS se aplica al estudio pedido, no al fijado) y devuelve el valor previo.
      expect((await c.query(SQL_USO, [b.id])).rows[0].rucs_usados).toBe(5);
      expect(await tenantDeSesion(c), "con otro estudio").toBe(a.id);
      expect((await c.query(SQL_USO, [a.id])).rows[0].rucs_usados).toBe(2);
      expect(await tenantDeSesion(c), "dos llamadas seguidas").toBe(a.id);
      const mala = await enSavepoint(c, SQL_USO, [null]);
      expect(mala.ok ? "ok" : mala.code, "estudio nulo").toBe("22023");
      expect(await tenantDeSesion(c), "tras un error").toBe(a.id);
      await c.query("ROLLBACK");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("`app.tenant_id` no se queda fijado a nivel de sesion: otra transaccion de la misma conexion no lo ve", async () => {
    const x = await estudio({ clientes: 1 });
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_auth");
      await c.query(SQL_USO, [x.id]);
      await c.query("COMMIT");
      expect(await tenantDeSesion(c)).toBe("");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("p_tenant nulo da 22023 (no 42501 ni resultados)", async () => {
    const r = await uso(null);
    expect(cod(r)).toBe("22023");
  });
});
