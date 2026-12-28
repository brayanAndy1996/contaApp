/* eslint-disable @typescript-eslint/no-explicit-any -- filas de pg sin tipar, como el resto del soporte de aislamiento */
// Soporte de las pruebas de BD de la spec 037 (T2, rojo hasta la migracion 0095). No es una prueba (no termina en .spec.ts).
// Siembra con el superusuario (MIGRATIONS_DATABASE_URL: pasa por FK, CHECK y triggers de insercion, no por RLS ni grants) un cliente
// con al menos una fila en CADA tabla clasificada (purga y conservada salvo `cliente_eliminacion`, que la crean las funciones de T9) y
// actua con un rol dado dentro de una transaccion del superusuario que SIEMPRE se revierte (`enRol`: SET LOCAL ROLE + `app.*` LOCAL).
// La limpieza es la de acceso-soporte (heredada): borra en modo `replica` toda tabla publica con `tenant_id` de los estudios creados.
// Datos sinteticos: RUC y razon social generados; las credenciales llevan centinelas reconocibles (D-7, CA-9).
//
// CONTRATO QUE FIJAN LAS PRUEBAS DE T2 (T8 lo implementa en 0095; T3/T9 siguen con las funciones). Lo que el plan deja abierto lo
// fija T2 [T2]:
//   Rol `contapp_purgador`: NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION, sin contrasena, sin
//     miembros y miembro de nadie; ningun rol de la app ni contapp_migrator hace SET ROLE a el (42501). [T2] Es dueño SOLO de las dos
//     funciones `interno.*` (ninguna tabla, esquema, vista ni secuencia) y no tiene CREATE en ningun esquema.
//   Privilegios [T2]: tabla por tabla, SELECT y DELETE (exactamente) en cada tabla `purga` de CLASIFICACION (desde T16 tambien
//     `gnd_ciiu`, purga por clave RUC: H-1 de la ronda 1, 0096); en `auditoria` SELECT y
//     DELETE de tabla + UPDATE solo de la columna `datos`; en `auditoria_descifrado` SELECT y DELETE; en `cliente_eliminacion` a lo
//     sumo SELECT. En ninguna otra relacion nada; nunca INSERT, TRUNCATE, REFERENCES ni TRIGGER.
//   Politicas: las propias `TO contapp_purgador` son EXACTAMENTE auditoria (SELECT, UPDATE, DELETE) y notificacion (SELECT, DELETE),
//     todas atadas a `tenant_id = app.tenant_id`; en las demas tablas de purga le alcanza `tenant_isolation FOR ALL` (PUBLIC).
//   Triggers de solo insercion (D-2): las de SOLO_INSERCION (13 en 037; 14 desde 032) mas `auditoria`. Funciones SECURITY INVOKER (current_user es quien
//     borra), dueño contapp_migrator, `search_path = pg_catalog, pg_temp`. Cada tabla con trigger BEFORE ... TRUNCATE por sentencia.
//     DELETE por fila solo si current_user = contapp_purgador y la fila es del cliente de `app.cliente_purga` (las hijas sin cliente_id,
//     por su padre: venta_cruce_emitido por venta_cruce). Fuera de eso 42501 (o 0 filas, nunca borra). UPDATE y TRUNCATE: 42501
//     a todos (regla_importacion y regla_candidata solo prohiben DELETE y TRUNCATE; venta_exclusion conserva su cierre unico).
//     `auditoria`: UPDATE solo de `datos` a exactamente {"anonimizado": true}, por contapp_purgador, con `app.purga_modo = 'cliente'` y
//     en filas del cliente de `app.cliente_purga` (cliente_id o entidad_id); DELETE solo por contapp_purgador, con
//     `app.purga_modo = 'retencion'` y en filas con ocurrida_en < now() - 5 años. Lo demas 42501 (o 0 filas).
//   Funciones (firmas regprocedure): FUNCIONES_037 (dueño contapp_migrator, SECURITY DEFINER, search_path fijo, EXECUTE solo el rol
//     indicado) y FUNCIONES_INTERNAS_037 (dueño contapp_purgador, SECURITY DEFINER, search_path fijo, EXECUTE solo contapp_migrator).
//   `cliente_eliminacion` (conservada): columna `cliente_id` sin FK (la tabla existe tras 0095; el inventario la exige).
//   Inventario D-6 [T16, H-2; T18, H-7]: FK a cliente, columnas uuid/texto/json(b) con `cliente` en el nombre, cualquier uuid[],
//     columnas de RUC (texto, json(b), bigint o numeric sin decimales; nombres sin distinguir mayusculas) y vistas (materializadas
//     o no) que derivan de ellas; lista cerrada en CLASIFICACION (purga | conservada | fuera con justificacion).
import { randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { EscenarioCatalogo } from "./catalogo-global-soporte";
import type { ClientePrueba } from "./trabajos-soporte";

export const PURGADOR = "contapp_purgador";
export const MIGRATOR = "contapp_migrator";

/** Roles de la app y los internos (ninguno superusuario). */
export const ROLES_APP = [
  "contapp_app",
  "contapp_auth",
  "contapp_backend",
  "contapp_enumerador",
  "contapp_platform",
  "contapp_registrador",
  "contapp_worker",
] as const;

/** Las cinco publicas de 0095 y el unico rol de la app con EXECUTE (plan 037, Contratos: BD). */
export const FUNCIONES_037: { firma: string; ejecuta: string }[] = [
  { firma: "auditoria_retencion_purgar()", ejecuta: "contapp_worker" },
  { firma: "cliente_eliminacion_archivos_purgados(uuid)", ejecuta: "contapp_worker" },
  { firma: "cliente_eliminacion_cancelar(uuid)", ejecuta: "contapp_backend" },
  { firma: "cliente_eliminacion_purgar(uuid)", ejecuta: "contapp_worker" },
  { firma: "cliente_eliminacion_solicitar(uuid,text)", ejecuta: "contapp_backend" },
];

/** Las dos de `interno` (dueño contapp_purgador; EXECUTE solo contapp_migrator: las llaman las publicas del worker). */
export const FUNCIONES_INTERNAS_037 = ["interno.auditoria_retener()", "interno.cliente_purgar(uuid)"] as const;

/** `fuera`: el inventario la ve (p. ej. por una columna de RUC) pero no guarda datos del cliente; exige justificacion. */
export type Destino = "purga" | "conservada" | "fuera";
export type Clasificada =
  | {
      destino: "purga" | "conservada";
      /** WHERE (sin alias) que elige las filas de un cliente; `$1` = id del cliente. */
      filtro: string;
    }
  | {
      destino: "fuera";
      /** Nunca elige filas: una tabla fuera de alcance no tiene filas «del cliente». */
      filtro: "false";
      /** Por que no guarda datos del cliente (obligatoria, no vacia). */
      justificacion: string;
    };

const DEL_CLIENTE = "cliente_id = $1";
const porPadre = (columna: string, padre: string): string =>
  `${columna} in (select x.id from public.${padre} x where x.cliente_id = $1)`;
/** Por la clave RUC del cliente dentro de SU estudio (no la del mismo RUC en otro estudio). */
const POR_RUC = "(tenant_id, ruc) in (select x.tenant_id, x.ruc from public.cliente x where x.id = $1)";
const fuera = (justificacion: string): Clasificada => ({ destino: "fuera", filtro: "false", justificacion });

/**
 * D-6: lista CERRADA de toda relacion que el inventario detecta (ver `inventarioDetalle`): columna que nombra a un cliente, FK
 * (directa o transitiva) a `cliente`, cualquier columna uuid[], cualquier columna de RUC y las vistas que derivan de ellas. Cada una con su tratamiento: purga,
 * conservada o fuera de alcance justificada. Una tabla nueva que aparezca en el inventario sin estar aqui rompe
 * `cliente-purga-inventario.spec.ts`, y una clasificada que el inventario ya no ve tambien.
 */
export const CLASIFICACION: Record<string, Clasificada> = {
  cliente: { destino: "purga", filtro: "id = $1" },
  // Con cliente_id y FK a cliente.
  archivo_generado: { destino: "purga", filtro: DEL_CLIENTE },
  asignacion: { destino: "purga", filtro: DEL_CLIENTE },
  buzon_adjunto: { destino: "purga", filtro: DEL_CLIENTE },
  buzon_atencion: { destino: "purga", filtro: DEL_CLIENTE },
  buzon_estado_cliente: { destino: "purga", filtro: DEL_CLIENTE },
  buzon_mensaje: { destino: "purga", filtro: DEL_CLIENTE },
  compra: { destino: "purga", filtro: DEL_CLIENTE },
  compra_operacion: { destino: "purga", filtro: DEL_CLIENTE },
  compra_periodo: { destino: "purga", filtro: DEL_CLIENTE },
  correccion_confirmacion: { destino: "purga", filtro: DEL_CLIENTE },
  credencial: { destino: "purga", filtro: DEL_CLIENTE },
  declaracion_mensual: { destino: "purga", filtro: DEL_CLIENTE },
  documento_xml: { destino: "purga", filtro: DEL_CLIENTE },
  documento_xml_obtencion: { destino: "purga", filtro: DEL_CLIENTE },
  gnd_cliente_categorias: { destino: "purga", filtro: DEL_CLIENTE },
  job_registro: { destino: "purga", filtro: DEL_CLIENTE },
  propuesta: { destino: "purga", filtro: DEL_CLIENTE },
  prorrata_mes_manual: { destino: "purga", filtro: DEL_CLIENTE },
  prorrata_obtencion: { destino: "purga", filtro: DEL_CLIENTE },
  prorrata_usada_manual: { destino: "purga", filtro: DEL_CLIENTE },
  regla_aprendida: { destino: "purga", filtro: DEL_CLIENTE },
  regla_candidata: { destino: "purga", filtro: DEL_CLIENTE },
  regla_confirmacion: { destino: "purga", filtro: DEL_CLIENTE },
  regla_importacion: { destino: "purga", filtro: DEL_CLIENTE },
  venta: { destino: "purga", filtro: DEL_CLIENTE },
  venta_cruce: { destino: "purga", filtro: DEL_CLIENTE },
  venta_exclusion: { destino: "purga", filtro: DEL_CLIENTE },
  venta_periodo: { destino: "purga", filtro: DEL_CLIENTE },
  venta_salto_justificado: { destino: "purga", filtro: DEL_CLIENTE },
  // Spec 059b (0115): las versiones de una venta corregida (con cliente_id y FK a venta).
  venta_version: { destino: "purga", filtro: DEL_CLIENTE },
  // Spec 032 (T8, 0106, plan D-5): el envio a SUNAT y su confirmacion (con cliente_id y FK a cliente).
  envio_sire: { destino: "purga", filtro: DEL_CLIENTE },
  envio_confirmacion: { destino: "purga", filtro: DEL_CLIENTE },
  // Con cliente_id sin FK (D-5: se borran sus notificaciones y avisos de correo).
  notificacion: { destino: "purga", filtro: DEL_CLIENTE },
  correo_envio_aviso: { destino: "purga", filtro: DEL_CLIENTE },
  // Hijas sin cliente_id (por su padre).
  compra_evaluacion: { destino: "purga", filtro: porPadre("compra_id", "compra") },
  compra_hallazgo: { destino: "purga", filtro: porPadre("compra_id", "compra") },
  compra_version: { destino: "purga", filtro: porPadre("compra_id", "compra") },
  // [T2] La palabra aprendida de una compra de A la nombra (CHECK: origen 'aprendida' exige compra_origen_id): se borra.
  gnd_palabra_estudio: { destino: "purga", filtro: porPadre("compra_origen_id", "compra") },
  propuesta_diferencia: { destino: "purga", filtro: porPadre("propuesta_id", "propuesta") },
  regla_aceptacion: { destino: "purga", filtro: porPadre("regla_id", "regla_aprendida") },
  regla_aplicacion: { destino: "purga", filtro: porPadre("regla_id", "regla_aprendida") },
  venta_cruce_emitido: { destino: "purga", filtro: porPadre("cruce_id", "venta_cruce") },
  // Spec 032 (T8, 0106, plan D-5): los errores de SUNAT de un envio, por su envio.
  envio_sire_error: { destino: "purga", filtro: porPadre("envio_id", "envio_sire") },
  // Por la clave RUC (H-1, ronda 1): cache de CIIU del estudio por RUC (spec 027 R-14, ~30 dias); guarda el RUC del propio cliente.
  // Se borran las filas del MISMO estudio cuyo RUC es el del cliente purgado; la del mismo RUC en otro estudio queda.
  gnd_ciiu: { destino: "purga", filtro: POR_RUC },
  // Fuera de alcance (las detecta la columna de RUC; no guardan datos del cliente).
  tenant: fuera("ruc_estudio es el RUC del propio estudio, no el de un cliente; vive lo que vive el estudio"),
  "auth.registro_pendiente": fuera("ruc_estudio del estudio que se registra (pendiente, vence a las 24 h); no hay cliente aun"),
  proveedor_global: fuera(
    "catalogo de plataforma sin tenant_id (spec 033): proveedores por RUC 20 curados por el super-admin, no datos del estudio; el aporte del estudio (correccion_confirmacion) si se purga",
  ),
  proveedor_global_historial: fuera(
    "historial de solo insercion del catalogo de plataforma (spec 033), sin tenant_id: ediciones del super-admin, no datos del estudio",
  ),
  // Conservadas: la auditoria se anonimiza (D-5) y se purga a los 5 años (D-8); los descifrados quedan hasta los 5 años.
  auditoria: { destino: "conservada", filtro: "cliente_id = $1 or entidad_id = $1" },
  auditoria_descifrado: { destino: "conservada", filtro: DEL_CLIENTE },
  cliente_eliminacion: { destino: "conservada", filtro: DEL_CLIENTE },
};

export const TABLAS_PURGA = Object.keys(CLASIFICACION)
  .filter((t) => CLASIFICACION[t]!.destino === "purga")
  .sort();
export const TABLAS_CONSERVADAS = Object.keys(CLASIFICACION)
  .filter((t) => CLASIFICACION[t]!.destino === "conservada")
  .sort();
/** Fuera de alcance justificada: el inventario las ve, no guardan datos del cliente; ni se purgan ni se cuentan. */
export const TABLAS_FUERA = Object.keys(CLASIFICACION)
  .filter((t) => CLASIFICACION[t]!.destino === "fuera")
  .sort();

/**
 * Tablas de purga de solo insercion por trigger (spec 037: «Trece»; 032 suma `envio_sire_error`: catorce), en orden de borrado entre ellas (hijas antes que padres).
 * `update`: el trigger tambien rechaza UPDATE (las dos de importaciones solo prohiben el borrado).
 */
export const SOLO_INSERCION: { tabla: string; update: boolean }[] = [
  { tabla: "declaracion_mensual", update: true },
  { tabla: "prorrata_obtencion", update: true },
  { tabla: "prorrata_mes_manual", update: true },
  { tabla: "prorrata_usada_manual", update: true },
  { tabla: "regla_candidata", update: false },
  { tabla: "regla_importacion", update: false },
  { tabla: "venta_cruce_emitido", update: true },
  { tabla: "venta_cruce", update: true },
  { tabla: "venta_exclusion", update: true },
  // Spec 059b (0115): antes que `venta` (quince desde 059b).
  { tabla: "venta_version", update: true },
  { tabla: "venta", update: true },
  { tabla: "buzon_atencion", update: true },
  { tabla: "archivo_generado", update: true },
  { tabla: "correccion_confirmacion", update: true },
  // Spec 032 (T8, 0106, plan D-5): los errores de SUNAT de un envio (catorce desde 032).
  { tabla: "envio_sire_error", update: true },
];

/** Orden de borrado de TODAS las tablas de purga (hijas antes que padres; `cliente` al final). */
export const ORDEN_PURGA = [
  "correo_envio_aviso",
  "notificacion",
  "regla_aceptacion",
  "regla_aplicacion",
  "regla_confirmacion",
  "regla_candidata",
  "regla_importacion",
  "correccion_confirmacion",
  "gnd_palabra_estudio",
  "compra_hallazgo",
  "compra_evaluacion",
  "compra_version",
  "compra",
  "documento_xml",
  "documento_xml_obtencion",
  "regla_aprendida",
  "venta_exclusion",
  "venta_version",
  "venta",
  "propuesta_diferencia",
  "propuesta",
  "compra_operacion",
  "compra_periodo",
  "venta_periodo",
  "venta_salto_justificado",
  // Spec 032 (T8, 0106, plan D-5): los envios antes de las versiones a las que apuntan (errores y confirmaciones antes que su envio).
  "envio_sire_error",
  "envio_confirmacion",
  "envio_sire",
  "archivo_generado",
  "declaracion_mensual",
  "prorrata_obtencion",
  "prorrata_mes_manual",
  "prorrata_usada_manual",
  "venta_cruce_emitido",
  "venta_cruce",
  "buzon_atencion",
  "buzon_adjunto",
  "buzon_mensaje",
  "buzon_estado_cliente",
  "gnd_cliente_categorias",
  "gnd_ciiu",
  "asignacion",
  "credencial",
  "job_registro",
  "cliente",
] as const;

const soloIdent = (s: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error("identificador invalido en la prueba");
  return s;
};

type Q = Pick<Pool, "query"> | PoolClient;

// ---- Inventario (D-6) ----------------------------------------------------------------------------------------------------------
export interface Detectada {
  tabla: string;
  /**
   * Por que la ve el inventario: `fk` (FK directa o transitiva a cliente), `cliente:<col>`, `uuid[]:<col>`, `ruc:<col>` o
   * `deriva:<relacion>` (vista o vista materializada que lee de una relacion del inventario).
   */
  motivos: string[];
}

/**
 * Relaciones que guardan o derivan filas (tablas r/p, vistas materializadas m y vistas v) de cualquier esquema que no sea del
 * sistema (desde pg_constraint, pg_attribute y pg_depend, sin depender de privilegios) con al menos uno de:
 *   - FK directa o transitiva a public.cliente (incluida `cliente`), se llame como se llame la columna;
 *   - una columna cuyo nombre contiene `cliente` (`cliente_id`, `otro_cliente_id`, `clientes`, `ClienteId`, ...) de tipo uuid,
 *     texto (text, varchar, char) o json/jsonb, o sus arrays: el id guardado como texto o una lista/objeto de clientes;
 *   - una columna uuid[] de cualquier nombre (una lista de ids que puede nombrar clientes sin FK posible);
 *   - una columna de RUC (`ruc`, `rucs`, `ruc_*`, `*_ruc`, `*_ruc_*`) de tipo texto, json/jsonb, bigint o numeric sin decimales (o sus
 *     arrays): identifica al cliente sin cliente_id (p. ej. la cache de CIIU por RUC). Un entero de 4 bytes no cabe un RUC (11
 *     digitos) y un numeric con decimales es un monto (`precio_ruc_extra`), no un RUC.
 *   - (vistas y vistas materializadas) dependencia directa o transitiva de una relacion que el inventario ve por lo anterior.
 * Los nombres se comparan sin distinguir mayusculas y con todo lo que no es letra o digito como `_` (`"RUC"`, `Ruc-Emisor`).
 * Nombre sin esquema si es `public`; si no, `esquema.tabla`. Ordenadas como `.sort()`.
 */
export async function inventarioDetalle(q: Q): Promise<Detectada[]> {
  const r = await q.query(
    `with recursive tablas as (
       select c.oid, c.relkind, case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end as tabla
         from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p', 'm', 'v') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
     ), fk(hija, padre) as (
       select c.conrelid, c.confrelid from pg_catalog.pg_constraint c where c.contype = 'f'
     ), alcanza(oid) as (
       select 'public.cliente'::regclass::oid
       union
       select fk.hija from fk join alcanza a on fk.padre = a.oid
     ), columnas as (
       select a.attrelid as oid, a.attname::text as col, regexp_replace(lower(a.attname), '[^a-z0-9]+', '_', 'g') as nombre,
              case when e.typtype = 'd' then e.typbasetype else e.oid end as base,
              t.typcategory = 'A' as es_array,
              case when e.typtype = 'd' then e.typtypmod else a.atttypmod end as typmod
         from pg_catalog.pg_attribute a
         join pg_catalog.pg_type t on t.oid = a.atttypid
         -- El elemento si es un array; el tipo base si es un dominio (p. ej. un dominio de RUC sobre char(11)).
         join pg_catalog.pg_type e on e.oid = case when t.typcategory = 'A' and t.typelem <> 0 then t.typelem else t.oid end
        where a.attnum > 0 and not a.attisdropped
     ), clases as (
       select c.*,
              c.base = 'uuid'::regtype as es_uuid,
              c.base in ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype, 'json'::regtype, 'jsonb'::regtype) as es_texto,
              c.base = 'int8'::regtype or (c.base = 'numeric'::regtype and (c.typmod = -1 or ((c.typmod - 4) & 65535) = 0)) as es_entero
         from columnas c
     ), base(oid, motivo) as (
       select oid, 'fk' from alcanza
       union all
       select oid, case
                when nombre ~ 'cliente' and (es_uuid or es_texto) then 'cliente:'
                when es_uuid and es_array then 'uuid[]:'
                else 'ruc:'
              end || col
         from clases
        where (nombre ~ 'cliente' and (es_uuid or es_texto))
           or (es_uuid and es_array)
           or (nombre ~ '(^|_)rucs?(_|$)' and (es_texto or es_entero))
     ), vista_de(vista, origen) as (
       select distinct w.ev_class, d.refobjid
         from pg_catalog.pg_depend d join pg_catalog.pg_rewrite w on w.oid = d.objid
        where d.classid = 'pg_catalog.pg_rewrite'::regclass and d.refclassid = 'pg_catalog.pg_class'::regclass
          and d.refobjid <> w.ev_class
     ), deriva(oid, origen) as (
       select v.vista, v.origen from vista_de v where v.origen in (select oid from base)
       union
       select v.vista, d.origen from vista_de v join deriva d on v.origen = d.oid
     ), motivos(oid, motivo) as (
       select oid, motivo from base
       union all
       select d.oid, 'deriva:' || t.tabla from deriva d join tablas t on t.oid = d.origen
     )
     select t.tabla, array_agg(distinct m.motivo) as motivos
       from motivos m join tablas t on t.oid = m.oid
      group by t.tabla`,
  );
  // Orden en JS (por unidades de codigo, como `.sort()`), no el de la collation de la BD.
  return r.rows
    .map((x) => ({ tabla: String(x.tabla), motivos: (x.motivos as string[]).map(String).sort() }))
    .sort((x, y) => (x.tabla < y.tabla ? -1 : x.tabla > y.tabla ? 1 : 0));
}

/** Nombres de las tablas del inventario (ver `inventarioDetalle`). */
export async function inventario(q: Q): Promise<string[]> {
  return (await inventarioDetalle(q)).map((d) => d.tabla);
}

/** Tablas del inventario que CLASIFICACION no clasifica (deberia ser []). */
export async function sinClasificar(q: Q): Promise<string[]> {
  return (await inventario(q)).filter((t) => !(t in CLASIFICACION));
}

/** Como `sinClasificar`, con el motivo: «tabla (motivo, ...)» para que el mensaje del fallo nombre la tabla y su columna. */
export async function sinClasificarDetalle(q: Q): Promise<string[]> {
  return (await inventarioDetalle(q)).filter((d) => !(d.tabla in CLASIFICACION)).map((d) => `${d.tabla} (${d.motivos.join(", ")})`);
}

/** Tablas clasificadas que no estan en el inventario (no existen o ya no nombran a un cliente; deberia ser []). */
export async function sobrantes(q: Q): Promise<string[]> {
  const inv = new Set(await inventario(q));
  return Object.keys(CLASIFICACION)
    .filter((t) => !inv.has(t))
    .sort();
}

// ---- Conteo y huella por tabla (CA-3) -------------------------------------------------------------------------------------------
export interface Huella {
  n: number;
  hash: string;
}

/** Conteo y md5 de las filas del cliente en cada tabla (orden estable). Con el superusuario ve todo; con un rol, lo que su RLS deja. */
export async function huellas(
  q: Q,
  clienteId: string,
  tablas: readonly string[] = TABLAS_PURGA,
): Promise<Record<string, Huella>> {
  const salida: Record<string, Huella> = {};
  for (const t of tablas) {
    const c = CLASIFICACION[t];
    if (!c) throw new Error(`tabla sin clasificar: ${t}`);
    if (c.destino === "fuera") throw new Error(`tabla fuera de alcance, sin filas del cliente: ${t}`);
    const r = await q.query(
      `select count(*)::int as n, coalesce(md5(string_agg(md5(t::text), ',' order by md5(t::text))), '') as hash
         from public.${soloIdent(t)} t where ${c.filtro}`,
      [clienteId],
    );
    salida[t] = { n: Number(r.rows[0].n), hash: String(r.rows[0].hash) };
  }
  return salida;
}

export async function contarDe(q: Q, tabla: string, clienteId: string): Promise<number> {
  const c = CLASIFICACION[tabla];
  if (!c) throw new Error(`tabla sin clasificar: ${tabla}`);
  if (c.destino === "fuera") throw new Error(`tabla fuera de alcance, sin filas del cliente: ${tabla}`);
  const r = await q.query(`select count(*)::int as n from public.${soloIdent(tabla)} where ${c.filtro}`, [clienteId]);
  return Number(r.rows[0].n);
}

// ---- Actuar con un rol en una transaccion revertida ------------------------------------------------------------------------------
export type Resultado = { ok: true; filas: number; rows: any[] } | { ok: false; code: string; message: string };

/** "toca" (>= 1 fila), "sin_filas" (0) o el SQLSTATE. */
export const desenlace = (r: Resultado): string => (r.ok ? (r.filas > 0 ? "toca" : "sin_filas") : r.code);
/** No toco nada: error 42501 o 0 filas. */
export const NO_TOCA = ["42501", "sin_filas"];

/** Intenta `sql` y lo deshace SIEMPRE (SAVEPOINT + ROLLBACK TO): cada intento ve el mismo estado. Devuelve el desenlace. */
export async function intento(s: Sesion, sql: string, values: unknown[] = []): Promise<string> {
  await s.c.query("SAVEPOINT intento037");
  try {
    const r = await s.c.query(sql, values);
    if (r.command === "TRUNCATE") return "trunco";
    return (r.rowCount ?? 0) > 0 ? "toca" : "sin_filas";
  } catch (e) {
    return String((e as { code?: string }).code ?? "sin_codigo");
  } finally {
    await s.c.query("ROLLBACK TO SAVEPOINT intento037");
  }
}

/** DELETE de las filas del cliente en la tabla (filtro de CLASIFICACION). */
export const sqlBorrar = (tabla: string): string =>
  `delete from public.${soloIdent(tabla)} where ${CLASIFICACION[tabla]!.filtro}`;
/** UPDATE inocuo (tenant_id = tenant_id) de las filas del cliente. */
export const sqlActualizar = (tabla: string): string =>
  `update public.${soloIdent(tabla)} set tenant_id = tenant_id where ${CLASIFICACION[tabla]!.filtro}`;
export const sqlTruncar = (tabla: string): string => `truncate table public.${soloIdent(tabla)} cascade`;

export interface ContextoPurga {
  tenantId?: string | null;
  clientePurga?: string | null;
  purgaModo?: string | null;
  userId?: string | null;
  trabajoId?: string | null;
}

export interface Sesion {
  c: PoolClient;
  /** Una sentencia dentro de un SAVEPOINT (la transaccion sigue viva tras un error). */
  q(sql: string, values?: unknown[]): Promise<Resultado>;
}

const GUC: Record<keyof ContextoPurga, string> = {
  tenantId: "app.tenant_id",
  clientePurga: "app.cliente_purga",
  purgaModo: "app.purga_modo",
  userId: "app.user_id",
  trabajoId: "app.trabajo_id",
};

/**
 * En una conexion del superusuario: BEGIN; SET LOCAL ROLE `rol` (null = superusuario); `app.*` con set_config LOCAL; `fn`; SIEMPRE
 * ROLLBACK (y la conexion se descarta). Un rol inexistente lanza (antes de 0095: «role "contapp_purgador" does not exist»).
 */
export async function enRol<T>(
  admin: Pool,
  rol: string | null,
  ctx: ContextoPurga,
  fn: (s: Sesion) => Promise<T>,
): Promise<T> {
  const c = await admin.connect();
  let n = 0;
  const s: Sesion = {
    c,
    async q(sql, values = []) {
      const sp = `p037_${++n}`;
      await c.query(`SAVEPOINT ${sp}`);
      try {
        const r = await c.query(sql, values);
        await c.query(`RELEASE SAVEPOINT ${sp}`);
        return { ok: true, filas: r.rowCount ?? 0, rows: r.rows };
      } catch (e) {
        await c.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        const err = e as { code?: string; message?: string };
        return { ok: false, code: String(err.code ?? "sin_codigo"), message: String(err.message ?? "") };
      }
    },
  };
  try {
    await c.query("BEGIN");
    if (rol) await c.query(`SET LOCAL ROLE ${soloIdent(rol)}`);
    for (const k of Object.keys(GUC) as (keyof ContextoPurga)[]) {
      const v = ctx[k];
      if (v !== undefined && v !== null) await c.query("select set_config($1, $2, true)", [GUC[k], v]);
    }
    return await fn(s);
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release(true);
  }
}

// ---- Siembra ----------------------------------------------------------------------------------------------------------------------
export interface ClienteSembrado extends ClientePrueba {
  tenantId: string;
  razonSocial: string;
  usuarioId: string;
  /** Centinela de la credencial SOL (ciphertext `ct-<centinela>`, dek `dek-<centinela>`). */
  centinela: string;
  credencialId: string;
  /** auditoria: fila reciente con cliente_id; fila sin cliente_id que lo nombra por entidad_id; fila de hace 6 años. */
  auditoria: { conCliente: string; porEntidad: string; vieja: string };
}

const hex = (n: number): string => randomBytes(n).toString("hex");
const PERIODO = "202610";

export class EscenarioPurga extends EscenarioCatalogo {
  /** Estudio nuevo (sin plan: no hace falta para las tablas clasificadas). */
  async estudioPurga(): Promise<string> {
    return (await this.estudio()).id;
  }

  /** Cliente con razon social centinela y al menos una fila en cada tabla clasificada (salvo cliente_eliminacion). */
  async sembrar(tenantId: string): Promise<ClienteSembrado> {
    const a = this.admin;
    const razonSocial = `CENTINELA RS ${hex(4).toUpperCase()} SAC`;
    const id = await this.ea.cliente(tenantId, razonSocial);
    const ruc = String((await a.query("select ruc from cliente where id = $1", [id])).rows[0].ruc);
    const c: ClientePrueba = { id, ruc };
    const u = await this.usuarioDe(tenantId);
    await this.asignar(tenantId, id, u, "responsable");

    // Compras: propuesta + compra + version 1 (helper), version 2, operacion, periodo generado, XML, evaluacion y hallazgo.
    const k = await this.compra(tenantId, c, { usuarioId: u });
    await this.version(tenantId, k.id, 2);
    await this.operacion(tenantId, c, { usuarioId: u });
    await this.periodoDe("compras", tenantId, c, PERIODO, "generado", u);
    const xml = await this.xml(tenantId, c, { rucEmisor: "20701000260", tipo: "01", serie: "F001", numero: hex(3) });
    await a.query(
      `insert into compra_evaluacion (tenant_id, compra_id, version_n, n, documento_xml_id) values ($1, $2, 2, 1, $3)`,
      [tenantId, k.id, xml],
    );
    await a.query(
      `insert into compra_hallazgo (tenant_id, compra_id, version_n, evaluacion_n, regla, lecturas, requiere_confirmacion)
       values ($1, $2, 2, 1, 'R-ISC', '{}'::jsonb, false)`,
      [tenantId, k.id],
    );
    await a.query(
      `insert into documento_xml_obtencion (tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, estado)
       values ($1, $2, '20701000260', '01', 'F001', $3, 'pendiente')`,
      [tenantId, id, String(Math.floor(Math.random() * 1e6))],
    );
    const pdif = await this.propuesta(tenantId, c, { libro: "compras", distintas: 1 });
    await a.query(
      `insert into propuesta_diferencia (tenant_id, propuesta_id, clave, tipo, serie, numero, origen_existente, campos, valores_sire)
       values ($1, $2, '01-F001-1', '01', 'F001', '1', 'sire', '{total}', '{}'::jsonb)`,
      [tenantId, pdif],
    );
    await a.query(
      `insert into correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal)
       values ($1, $2, $3, '20701000260', 'R-ISC')`,
      [tenantId, id, k.id],
    );
    await a.query(
      `insert into gnd_palabra_estudio (tenant_id, palabra, categoria, origen, creado_por, compra_origen_id)
       values ($1, $2, 'juguetes', 'aprendida', $3, $4)`,
      [tenantId, `p${hex(6)}`, u, k.id],
    );
    await a.query(
      `insert into gnd_cliente_categorias (tenant_id, cliente_id, permitidas, quitadas, version) values ($1, $2, '{}', '{}', 1)`,
      [tenantId, id],
    );
    // Cache de CIIU del estudio con el RUC del propio cliente (H-1: purga por clave RUC).
    await a.query(`insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711')`, [tenantId, ruc]);

    // Ventas: sire (con propuesta), exclusion, salto, periodo generado, archivo.
    const v = await this.venta(tenantId, c, { numero: String(100 + Math.floor(Math.random() * 1000)) });
    await this.versionVenta(tenantId, id, v, { accion: "cero", usuarioId: u }); // antes de excluir: una excluida no se corrige
    await this.exclusion(tenantId, id, v, { por: u });
    await this.salto(tenantId, id, {});
    await this.periodoDe("ventas", tenantId, c, PERIODO, "generado", u);
    await this.archivo(tenantId, c, u);

    // Envio a SUNAT (032): un envio final con un error de SUNAT y una confirmacion vigente (sin version: operacion `aceptar`).
    const envio = (
      await a.query(
        `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, estado, creado_por)
         values ($1, $2, $3, 'compras', 'aceptar', 'rechazado', $4) returning id`,
        [tenantId, id, PERIODO, u],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into envio_sire_error (tenant_id, envio_id, cod, mensaje, linea) values ($1, $2, '1024', 'Error sintetico', 1)`,
      [tenantId, envio],
    );
    await a.query(
      `insert into envio_confirmacion (tenant_id, cliente_id, periodo, libro, operacion, usuario_id, expira_en)
       values ($1, $2, $3, 'compras', 'aceptar', $4, now() + interval '5 minutes')`,
      [tenantId, id, PERIODO, u],
    );

    // Reglas: aprendida, aplicacion (version 2), aceptacion, confirmacion, importacion y candidata.
    const regla = await this.regla(tenantId, c);
    const apl = (
      await a.query(
        `insert into regla_aplicacion (tenant_id, regla_id, compra_id, version_n, periodo) values ($1, $2, $3, 2, $4) returning id`,
        [tenantId, regla, k.id, PERIODO],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into regla_aceptacion (tenant_id, regla_aplicacion_id, regla_id, periodo) values ($1, $2, $3, $4)`,
      [tenantId, apl, regla, PERIODO],
    );
    await this.confirmacion(tenantId, this.rucNuevo(), "DG", { cliente: c, regla });
    const imp = (
      await a.query(
        `insert into regla_importacion (tenant_id, cliente_id, periodos, periodo_hasta, solicitada_por)
         values ($1, $2, '{202610}', $3, $4) returning id`,
        [tenantId, id, PERIODO, u],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into regla_candidata (tenant_id, cliente_id, importacion_id, doc_tipo, doc_numero, n_total, periodos_con_proveedor)
       values ($1, $2, $3, '6', '20701000260', 0, 0)`,
      [tenantId, id, imp],
    );

    // Prorrata.
    const obt = (
      await a.query(
        `insert into prorrata_obtencion (tenant_id, cliente_id, periodo_hasta, periodos_leidos)
         values ($1, $2, $3, '{202610}'::char(6)[]) returning id`,
        [tenantId, id, PERIODO],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into declaracion_mensual (tenant_id, cliente_id, periodo, numero_orden, fecha_presentacion, tipo, ventas_gravadas_base,
         ventas_gravadas_igv, exportaciones, no_gravadas, igv_adq_dg, igv_adq_dgng, obtencion_id)
       values ($1, $2, $3, 1, '2026-11-10', 'original', 100.00, 18.00, 0.00, 0.00, 10.00, 0.00, $4)`,
      [tenantId, id, PERIODO, obt],
    );
    await a.query(
      `insert into prorrata_mes_manual (tenant_id, cliente_id, periodo, version, accion, gravadas, exportaciones, no_gravadas, motivo, autor)
       values ($1, $2, $3, 1, 'guardado', 1.00, 0.00, 0.00, 'prueba 037', $4)`,
      [tenantId, id, PERIODO, u],
    );
    await a.query(
      `insert into prorrata_usada_manual (tenant_id, cliente_id, periodo, version, porcentaje, autor) values ($1, $2, $3, 1, 50.00, $4)`,
      [tenantId, id, PERIODO, u],
    );

    // Cruce de ventas.
    const cruce = (
      await a.query(
        `insert into venta_cruce (tenant_id, cliente_id, periodo, emitidos, vigentes, anulados) values ($1, $2, $3, 1, 1, 0) returning id`,
        [tenantId, id, PERIODO],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into venta_cruce_emitido (tenant_id, cruce_id, tipo, serie, numero, clave, fecha_emision, doc_receptor, moneda, total,
         estado, fuente)
       values ($1, $2, '01', 'F001', '1', '01-F001-1', '2026-10-05', '-', 'PEN', 10.00, 'vigente', 'portal')`,
      [tenantId, cruce],
    );

    // Buzon.
    await a.query(`insert into buzon_estado_cliente (tenant_id, cliente_id) values ($1, $2)`, [tenantId, id]);
    const msj = (
      await a.query(
        `insert into buzon_mensaje (tenant_id, cliente_id, id_sunat, asunto, remitente, fecha, categoria, critico, version_catalogo)
         values ($1, $2, $3, 'Aviso sintetico', 'SUNAT', now(), 'otro', false, 1) returning id`,
        [tenantId, id, `m${hex(6)}`],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into buzon_adjunto (tenant_id, cliente_id, mensaje_id, id_sunat, nombre, omitido)
       values ($1, $2, $3, 'adj1', 'adjunto.pdf', 'mime')`,
      [tenantId, id, msj],
    );
    await a.query(
      `insert into buzon_atencion (tenant_id, cliente_id, mensaje_id, accion, usuario_id) values ($1, $2, $3, 'atendido', $4)`,
      [tenantId, id, msj, u],
    );

    // Trabajos, credencial (centinela) y descifrados.
    await this.job(tenantId, c, { estado: "completado" });
    const centinela = `CENT${hex(6)}`;
    const credencialId = await this.credencialCentinela(tenantId, id, centinela);
    await a.query(
      `insert into auditoria_descifrado (tenant_id, credencial_id, cliente_id, tipo, motivo, resultado) values ($1, $2, $3, 'sol', 'prueba.037', 'ok')`,
      [tenantId, credencialId, id],
    );

    // Notificacion y aviso de correo diferido.
    const notif = (
      await a.query(
        `insert into notificacion (tenant_id, usuario_id, tipo, cliente_id, params, clave_dedupe)
         values ($1, $2, 'credencial_invalida', $3, '{}'::jsonb, $4) returning id`,
        [tenantId, u, id, `p037:${hex(8)}`],
      )
    ).rows[0].id as string;
    await a.query(
      `insert into correo_envio_aviso (tenant_id, notificacion_id, usuario_id, tipo, diferido_en, cliente_id)
       values ($1, $2, $3, 'credencial_invalida', now(), $4)`,
      [tenantId, notif, u, id],
    );

    // Auditoria: reciente con cliente_id (RUC y razon social en datos), sin cliente_id que lo nombra, y una de hace 6 años.
    const aud = async (clienteId: string | null, accion: string, datos: object, haceAnios = 0): Promise<string> =>
      (
        await a.query(
          `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, accion, cliente_id, entidad, entidad_id, datos)
           values ($1, date_trunc('milliseconds', clock_timestamp() - make_interval(years => $5::int)), 'sistema', $2, $3, 'cliente', $4,
                   $6::jsonb)
           returning id`,
          [tenantId, accion, clienteId, id, haceAnios, JSON.stringify(datos)],
        )
      ).rows[0].id as string;
    const auditoria = {
      conCliente: await aud(id, "cliente.editado", { cambios: { razon_social: [razonSocial, `${razonSocial} 2`] }, ruc }),
      porEntidad: await aud(null, "cliente.archivado", { ruc }),
      vieja: await aud(id, "cliente.editado", { cambios: { razon_social: [razonSocial, razonSocial] } }, 6),
    };

    return { id, ruc, tenantId, razonSocial, usuarioId: u, centinela, credencialId, auditoria };
  }
}
