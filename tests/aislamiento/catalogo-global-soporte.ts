/* eslint-disable @typescript-eslint/no-explicit-any -- filas de pg sin tipar, como el resto del soporte de aislamiento */
// Soporte de las pruebas de BD de la spec 033 (T3, rojo). No es una prueba (no termina en .spec.ts).
// Siembra estudios con o sin plan pagado, confirmaciones de 021 (`regla_confirmacion`), correcciones de 033 (`correccion_confirmacion`),
// administradores de plataforma y sesiones con el superusuario (MIGRATIONS_DATABASE_URL: pasa por FK y CHECK, no por RLS ni grants) y
// llama a las funciones como `contapp_backend` (pool de DATABASE_URL con SET LOCAL ROLE, o `withTenant`). La limpieza de acceso-soporte
// borra toda tabla con `tenant_id` del estudio (incluida `correccion_confirmacion`); aqui se borran ademas el catalogo global y su
// historial por RUC (los RUC los genera `rucNuevo`) y los planes propios. Datos sinteticos: ningun RUC ni razon social reales.
//
// CONTRATO QUE FIJAN LAS PRUEBAS DE T3 (T9 y T10 lo implementan; plan 033, Contratos: BD). Lo que el plan deja abierto lo fija T3 [T3]:
//   0090 · tablas
//     proveedor_global(ruc char(11) PK CHECK ^20[0-9]{9}$, razon_social text NULL CHECK char_length <= 200, emisor_isc boolean NOT NULL,
//       emisor_icbper boolean NOT NULL, nota text NULL CHECK char_length <= 500, activa boolean NOT NULL, version integer NOT NULL
//       CHECK >= 1, actualizada_en timestamptz NOT NULL); sin tenant_id. Dueño contapp_migrator. Grants: contapp_backend y
//       contapp_worker SELECT SOLO de (ruc, emisor_isc, emisor_icbper, activa); contapp_auth SELECT, INSERT, UPDATE; nadie DELETE ni
//       TRUNCATE; ningun otro rol de la app nada.
//       [T3] SIN politicas (como `gnd_palabra_global`/`plan`, tablas de plataforma de 006 y 027): una politica `USING (true)` en
//       `public` choca con `catalogo.spec.ts` («solo existen las politicas permitidas» y las de `auth_definer*`), que no se altera, y no
//       protege nada que los grants por columna no protejan ya. Si T9 la quiere, debe pedir aprobacion para cambiar `catalogo.spec.ts`.
//     proveedor_global_historial(id uuid PK DEFAULT uuid_v7(), ruc char(11) NOT NULL, accion text CHECK IN ('creado','editado',
//       'activado','desactivado'), antes jsonb NULL, despues jsonb NOT NULL, usuario_id uuid NOT NULL, ocurrida_en timestamptz NOT NULL);
//       sin tenant_id ni politicas; dueño contapp_migrator; solo contapp_auth SELECT e INSERT (sin UPDATE, DELETE ni TRUNCATE); ningun
//       otro rol de la app nada.
//     correccion_confirmacion(tenant_id uuid NOT NULL DEFAULT app.tenant_id, id uuid PK DEFAULT uuid_v7(), cliente_id uuid NOT NULL,
//       compra_id uuid NOT NULL, ruc_proveedor text NOT NULL CHECK ^20[0-9]{9}$, senal text NOT NULL CHECK IN ('R-ISC','R-ICB'),
//       creada_en timestamptz NOT NULL DEFAULT now()) y NADA MAS (sin usuario ni montos); UNIQUE (tenant_id, compra_id, senal);
//       [T3] FK (tenant_id, cliente_id) -> cliente y (tenant_id, compra_id) -> compra; RLS ENABLE + FORCE con solo `tenant_isolation`
//       FOR ALL; dueño contapp_migrator; ningun grant a ningun rol de la app.
//     estudio_regla_motor_codigo_valido con 'R-ICB'.
//     public.correccion_confirmar(p_compra uuid, p_senal text) RETURNS boolean: SECURITY DEFINER de contapp_migrator, search_path =
//       pg_catalog, pg_temp, EXECUTE solo contapp_backend. [T3] Orden: sin app.tenant_id -> 42501; p_senal fuera de R-ISC|R-ICB -> 22023;
//       compra nula, de otro estudio o inexistente -> P0002; cliente y RUC salen de la compra; doc_tipo <> '6' o RUC no 20, o aporte
//       apagado -> false sin escribir; si no, INSERT ... ON CONFLICT DO NOTHING y true (tambien si la fila ya existia).
//   0091 · funciones (primer argumento `p_token_hash bytea`: sesion viva, alta en admin_plataforma y factor <> 'pendiente'; si no,
//       42501 con mensaje fijo `permiso_denegado`). Las cuatro `auth.*`: dueño contapp_auth, search_path fijo, EXECUTE solo contapp_backend.
//     [T3] auth.catalogo_listar(p_token_hash bytea, p_busqueda text, p_limite integer) RETURNS SETOF public.proveedor_global: busqueda
//       nula o vacia = todos; si no, subcadena del RUC o de la razon social sin distinguir mayusculas; orden por ruc; limite 1..200 (si
//       no, 22023).
//     [T3] auth.catalogo_crear(p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean,
//       p_nota text) RETURNS SETOF public.proveedor_global (la fila nueva: activa, version 1). RUC ya existente -> CA420 (409
//       `ruc_existente`); 22023 si RUC no ^20[0-9]{9}$, razon social no nula fuera de 1..200 o con controles o marcas bidi, nota no nula
//       de mas de 500 o con controles, marcas nulas. Historial `creado` con antes NULL y despues = la fila (sin actualizada_en).
//     [T3] auth.catalogo_editar(p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean,
//       p_nota text, p_activa boolean, p_version integer) RETURNS SETOF public.proveedor_global (version + 1). 22023 entradas invalidas
//       (las de crear, activa o version nulas, version < 1), antes que P0002 RUC inexistente, antes que CA409 version distinta. Historial: `desactivado` si
//       activa pasa de true a false, `activado` si de false a true, si no `editado`; antes y despues = la fila.
//     [T3] auth.catalogo_historial(p_token_hash bytea, p_ruc text, p_limite integer) RETURNS TABLE (id uuid, ruc character, accion text,
//       antes jsonb, despues jsonb, usuario_id uuid, ocurrida_en timestamptz, ...): solo ese RUC, lo mas reciente primero; limite 1..200
//       (si no, 22023).
//     public.catalogo_senales(p_token_hash bytea) RETURNS TABLE (ruc character, senal text, n integer): SECURITY DEFINER de
//       contapp_migrator (sin BYPASSRLS), search_path fijo, EXECUTE solo contapp_backend. Un solo argumento y una sola firma (sin
//       filtros, ventana ni N). Cuenta estudios distintos por (RUC, senal) sobre los estudios con suscripcion `activa` de plan con
//       precio_mensual > 0 y aporte encendido (sin fila = encendido): `regla_confirmacion` de reglas no eliminadas (senal = destino) y
//       `correccion_confirmacion` (senal = R-ISC | R-ICB); solo n >= 3 (constante); orden por ruc, senal. `app.tenant_id` queda como
//       estaba (tambien si se llama dos veces en la misma transaccion y tras un error); nunca a nivel de sesion.
import { randomInt } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { EscenarioReglas, type Destino } from "./reglas-soporte";
import type { ClientePrueba } from "./trabajos-soporte";

export { conExecute, infoFuncion } from "./buzon-soporte";
export type { ClientePrueba };

export const TABLAS_PLATAFORMA = [
  "proveedor_global",
  "proveedor_global_historial",
] as const;
export const SENALES = ["DG", "DGNG", "DNG", "R-ISC", "R-ICB"] as const;
export type Senal = (typeof SENALES)[number];
export const N_MIN = 3;

/** Roles de la app (ninguno superusuario) para comprobar EXECUTE y grants. */
export const ROLES_APP = [
  "contapp_backend",
  "contapp_worker",
  "contapp_app",
  "contapp_platform",
  "contapp_enumerador",
  "contapp_auth",
  "contapp_registrador",
] as const;

/** Firmas (regprocedure) de las funciones de 0090 y 0091. */
export const FIRMAS = {
  confirmar: "correccion_confirmar(uuid,text)",
  senales: "catalogo_senales(bytea)",
  listar: "auth.catalogo_listar(bytea,text,integer)",
  crear: "auth.catalogo_crear(bytea,text,text,boolean,boolean,text)",
  editar: "auth.catalogo_editar(bytea,text,text,boolean,boolean,text,boolean,integer)",
  historial: "auth.catalogo_historial(bytea,text,integer)",
} as const;

export const SQL = {
  confirmar: "select public.correccion_confirmar($1::uuid, $2::text) as confirmada",
  senales: "select * from public.catalogo_senales($1::bytea)",
  listar: "select * from auth.catalogo_listar($1::bytea, $2::text, $3::int)",
  crear:
    "select * from auth.catalogo_crear($1::bytea, $2::text, $3::text, $4::boolean, $5::boolean, $6::text)",
  editar:
    "select * from auth.catalogo_editar($1::bytea, $2::text, $3::text, $4::boolean, $5::boolean, $6::text, $7::boolean, $8::int)",
  historial: "select * from auth.catalogo_historial($1::bytea, $2::text, $3::int)",
} as const;

export interface DatosProveedor {
  razon?: string | null;
  isc?: boolean | null;
  icbper?: boolean | null;
  nota?: string | null;
}

// ---- Llamadas con el detalle completo del error (para comprobar que no delata datos) ------------------------------------------
export type Llamada =
  | { ok: true; rows: any[] }
  | {
      ok: false;
      code: string;
      message: string;
      detail: string;
      hint: string;
      where: string;
    };

export const cod = (r: Llamada): string => (r.ok ? "ok" : r.code);
export function filas(r: Llamada): any[] {
  if (!r.ok) throw new Error(`la llamada fallo (SQLSTATE ${r.code})`);
  return r.rows;
}
/** Todo el texto que el error de PG lleva al cliente. */
export const textoError = (r: Llamada): string =>
  r.ok ? "" : [r.message, r.detail, r.hint, r.where].join(" | ");

function aLlamada(e: unknown): Llamada {
  const err = e as Record<string, unknown>;
  return {
    ok: false,
    code: String(err.code ?? ""),
    message: String(err.message ?? ""),
    detail: String(err.detail ?? ""),
    hint: String(err.hint ?? ""),
    where: String(err.where ?? ""),
  };
}

const soloRol = (rol: string): string => {
  if (!/^contapp_[a-z]+$/.test(rol)) throw new Error("rol invalido en la prueba");
  return rol;
};

/**
 * Una sentencia con `rol` en su propia transaccion sobre el pool de DATABASE_URL (contapp_app), con `app.tenant_id` y `app.user_id`
 * opcionales (locales). Confirma salvo error o `revertir`.
 */
export async function llamar(
  app: Pool,
  sql: string,
  values: unknown[] = [],
  o: {
    rol?: string;
    tenantId?: string | null;
    userId?: string | null;
    revertir?: boolean;
  } = {},
): Promise<Llamada> {
  const rol = soloRol(o.rol ?? "contapp_backend");
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    try {
      await c.query(`SET LOCAL ROLE ${rol}`);
      if (o.tenantId)
        await c.query("select set_config('app.tenant_id', $1, true)", [o.tenantId]);
      if (o.userId)
        await c.query("select set_config('app.user_id', $1, true)", [o.userId]);
      const r = await c.query(sql, values);
      await c.query(o.revertir ? "ROLLBACK" : "COMMIT");
      return { ok: true, rows: r.rows };
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      return aLlamada(e);
    }
  } finally {
    c.release();
  }
}

/** Como `llamar`, en un cliente ya tomado y dentro de un SAVEPOINT (la transaccion sigue viva tras un error). */
export async function enSavepoint(
  c: PoolClient,
  sql: string,
  values: unknown[] = [],
): Promise<Llamada> {
  await c.query("SAVEPOINT p033");
  try {
    const r = await c.query(sql, values);
    await c.query("RELEASE SAVEPOINT p033");
    return { ok: true, rows: r.rows };
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT p033").catch(() => undefined);
    return aLlamada(e);
  }
}

/** `app.tenant_id` visible en esta conexion ('' si no esta fijado). */
export async function tenantDeSesion(c: PoolClient): Promise<string> {
  const r = await c.query(
    "select coalesce(current_setting('app.tenant_id', true), '') as t",
  );
  return String(r.rows[0].t);
}

/** Las filas de las senales que son de los RUC dados (las demas son de otras pruebas o de la semilla). */
export const deRucs = (rows: any[], rucs: readonly string[]): any[] =>
  rows.filter((x) => rucs.includes(String(x.ruc)));

// ---- Escenario ---------------------------------------------------------------------------------------------------------------
export interface OpcionesEstudio {
  /** `null` = sin suscripcion. Por omision `activa`. */
  estado?: "activa" | "prueba" | null;
  /** Precio mensual del plan; por omision 49.00 (pagado). */
  precio?: string;
}

export class EscenarioCatalogo extends EscenarioReglas {
  private readonly planes = new Map<string, string>();
  private readonly rucs: string[] = [];
  private readonly admins: string[] = [];
  private readonly clientes = new Map<string, ClientePrueba>();
  private np = 0;

  /** RUC 20 sintetico y unico de la corrida (se borra del catalogo al final). */
  rucNuevo(): string {
    let r: string;
    do {
      r = `20${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
    } while (this.rucs.includes(r));
    this.rucs.push(r);
    return r;
  }

  /** Plan propio con ese precio mensual (uno por precio). */
  async planDe(precio: string): Promise<string> {
    const ya = this.planes.get(precio);
    if (ya) return ya;
    const codigo = `t33_${this.ea.esc.marca}_${++this.np}`;
    const r = await this.admin.query(
      `insert into plan (codigo, nombre, precio_mensual, precio_anual, max_rucs, max_usuarios, precio_ruc_extra,
                         max_rucs_extra, frecuencia_buzon_min, features, activo)
       values ($1, $2, $3, null, 10, 5, '1.00', 2, 1440, '{}'::jsonb, true) returning id`,
      [codigo, `Plan 033 ${codigo}`, precio],
    );
    const id = r.rows[0].id as string;
    this.planes.set(precio, id);
    return id;
  }

  /** Suscripcion insertada directamente. */
  async suscribir(tenantId: string, o: OpcionesEstudio = {}): Promise<void> {
    const estado = o.estado === undefined ? "activa" : o.estado;
    if (estado === null) return;
    await this.admin.query(
      `insert into suscripcion (tenant_id, plan_id, estado, prueba_vence_en, rucs_extra_contratados)
       values ($1, $2, $3, case when $3 = 'prueba' then now() + interval '14 days' else null end, 0)`,
      [tenantId, await this.planDe(o.precio ?? "49.00"), estado],
    );
  }

  /** Estudio nuevo con (por omision) plan pagado vigente. */
  async estudioCon(o: OpcionesEstudio = {}): Promise<string> {
    const x = (await this.estudio()).id;
    await this.suscribir(x, o);
    return x;
  }

  /** Un cliente por estudio, reutilizado. */
  async clienteDe(tenantId: string): Promise<ClientePrueba> {
    let c = this.clientes.get(tenantId);
    if (!c) {
      c = await this.cliente(tenantId);
      this.clientes.set(tenantId, c);
    }
    return c;
  }

  /**
   * Confirmacion de 021 (`regla_confirmacion`) del RUC en el destino: crea la regla del cliente (o la del cliente propio del estudio)
   * y la fila. Devuelve el id de la regla.
   */
  async confirmacion(
    tenantId: string,
    ruc: string,
    destino: Destino,
    o: {
      cliente?: ClientePrueba;
      eliminada?: boolean;
      origen?: "recordar" | "aceptada";
      regla?: string;
    } = {},
  ): Promise<string> {
    const c = o.cliente ?? (await this.clienteDe(tenantId));
    const regla =
      o.regla ??
      (await this.regla(tenantId, c, {
        docNumero: ruc,
        destino,
        eliminada: o.eliminada ?? false,
      }));
    await this.admin.query(
      `insert into regla_confirmacion (tenant_id, regla_id, cliente_id, ruc_proveedor, destino, origen)
       values ($1, $2, $3, $4, $5, $6)`,
      [tenantId, regla, c.id, ruc, destino, o.origen ?? "recordar"],
    );
    return regla;
  }

  /** Compra del cliente del estudio con ese proveedor (doc_tipo 6 por omision). */
  async compraDe(
    tenantId: string,
    docNumero: string,
    o: { docTipo?: string; cliente?: ClientePrueba } = {},
  ): Promise<{ id: string; clienteId: string }> {
    const c = o.cliente ?? (await this.clienteDe(tenantId));
    const s = await this.compra(tenantId, c, {
      docNumero,
      docTipo: o.docTipo ?? "6",
    });
    return { id: s.id, clienteId: c.id };
  }

  /** Correccion de 033 (`correccion_confirmacion`) insertada con el superusuario (para las senales). */
  async correccion(
    tenantId: string,
    ruc: string,
    senal: "R-ISC" | "R-ICB",
  ): Promise<string> {
    const k = await this.compraDe(tenantId, ruc);
    await this.admin.query(
      `insert into correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal)
       values ($1, $2, $3, $4, $5)`,
      [tenantId, k.clienteId, k.id, ruc, senal],
    );
    return k.id;
  }

  /** Filas de `correccion_confirmacion` de una compra (superusuario). */
  async correccionesDe(compraId: string): Promise<any[]> {
    return (
      await this.admin.query(
        `select tenant_id, cliente_id, compra_id, ruc_proveedor, senal from correccion_confirmacion
          where compra_id = $1 order by senal`,
        [compraId],
      )
    ).rows;
  }

  async correccionesDelEstudio(tenantId: string): Promise<number> {
    return Number(
      (
        await this.admin.query(
          "select count(*)::int as n from correccion_confirmacion where tenant_id = $1",
          [tenantId],
        )
      ).rows[0].n,
    );
  }

  /** Cuenta con alta en admin_plataforma y sesion viva (factor por omision `sin_factor`). */
  async administrador(
    factor: "sin_factor" | "verificado" | "pendiente" = "sin_factor",
  ): Promise<{ id: string; token: Buffer }> {
    const u = await this.ea.cuenta();
    await this.admin.query(
      "insert into admin_plataforma (usuario_id) values ($1)",
      [u.id],
    );
    this.admins.push(u.id);
    return { id: u.id, token: await this.sesionCon(u.id, factor) };
  }

  /** Sesion viva con el factor dado (las `pendiente` viven 5 minutos, como las de 029). */
  async sesionCon(
    usuarioId: string,
    factor: "sin_factor" | "verificado" | "pendiente",
    tenantActivo: string | null = null,
  ): Promise<Buffer> {
    const token = await this.ea.esc.sesion(usuarioId, tenantActivo);
    await this.admin.query(
      `update auth.sesion set factor = $2,
              expira_absoluta = case when $2 = 'pendiente' then now() + interval '5 minutes' else expira_absoluta end
        where token_hash = $1`,
      [token, factor],
    );
    return token;
  }

  /** Sesion viva del Dueño de un estudio (sin alta en admin_plataforma). */
  async sesionDeEstudio(): Promise<Buffer> {
    const x = (await this.estudio()).id;
    const u = await this.ea.miembro(x, "dueno");
    return this.ea.esc.sesion(u.id, x);
  }

  /** Fila del catalogo (superusuario). */
  async proveedor(ruc: string): Promise<any | undefined> {
    return (
      await this.admin.query("select * from proveedor_global where ruc = $1", [ruc])
    ).rows[0];
  }

  async historialDe(ruc: string): Promise<any[]> {
    return (
      await this.admin.query(
        "select * from proveedor_global_historial where ruc = $1 order by ocurrida_en, id",
        [ruc],
      )
    ).rows;
  }

  override async limpiar(): Promise<void> {
    const c = await this.admin.connect();
    try {
      await c.query("SET session_replication_role = replica");
      for (const [sql, v] of [
        ["delete from proveedor_global_historial where ruc = any($1::text[])", [this.rucs]],
        ["delete from proveedor_global where ruc = any($1::text[])", [this.rucs]],
        ["delete from admin_plataforma where usuario_id = any($1::uuid[])", [this.admins]],
      ] as const) {
        await c.query(sql, [...v]).catch(() => undefined);
      }
    } finally {
      c.release(true);
    }
    await super.limpiar();
    await this.admin
      .query("delete from plan where id = any($1::uuid[])", [[...this.planes.values()]])
      .catch(() => undefined);
  }
}
