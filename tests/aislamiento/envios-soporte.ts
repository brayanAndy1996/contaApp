// Soporte de las pruebas de BD de la spec 032 (T2, rojo). No es una prueba (no termina en .spec.ts). Datos sinteticos.
//
// CONTRATO DE BD QUE FIJAN LAS PRUEBAS DE T2 (T8 lo implementa desde la migracion 0106 y en `packages/db/src/{schema/envios.ts,envios/}`).
// Plan 032 «Tabla envio_sire» + las decisiones de T2 marcadas [T2] (nombres de funciones y de SQLSTATE: el plan no los fija) + las
// decisiones del 2026-12-08: spec P-5 y P-11; plan D-1 (auditoria dentro de las funciones), D-2 (R-7 en BD), D-3 (maquina de estados),
// D-4 (reenviar desde `incierto`), D-5 (purga del cliente de 037) y «Contratos fijados por la oleada 1».
//
// TABLAS (RLS ENABLE + FORCE, politica `tenant_isolation` FOR ALL sobre `app.tenant_id`, dueno contapp_migrator, `tenant_id` con el
// DEFAULT de contexto, PK `id uuid DEFAULT uuid_v7()`, FK compuestas (tenant_id, x) como el resto)
//   envio_sire(id, tenant_id, cliente_id, periodo char(6), libro text, operacion text, archivo_id uuid NULL, sha256_zip bytea NULL,
//     nom_archivo text NULL, estado text DEFAULT 'pendiente', num_ticket text NULL, cod_estado_sunat text NULL,
//     proxima_consulta timestamptz NULL, sin_coincidencia_en timestamptz NULL (D-4), creado_por uuid, creado_en timestamptz DEFAULT now(),
//     actualizado_en timestamptz DEFAULT now())
//     CHECK (23514): libro IN (compras, ventas); periodo AAAAMM; operacion IN (reemplazar, aceptar, preliminar); estado IN (los 11 del
//     plan); sha256_zip de 32 bytes si no es nulo; operacion = 'reemplazar' exige archivo_id, sha256_zip y nom_archivo no nulos [T2].
//     FK: (tenant_id, cliente_id) -> cliente; (tenant_id, creado_por) -> membresia; archivo_id -> archivo_generado.
//     Unico PARCIAL (tenant_id, cliente_id, periodo, libro) WHERE estado no final (P-11): pendiente, subiendo, en_proceso, incierto,
//     sin_respuesta, estado_desconocido. Finales: con_errores, sin_errores, rechazado, cancelado, requiere_no_domiciliados.
//   envio_sire_error(id, tenant_id, envio_id, cod text, mensaje text, linea integer NULL, creado_en timestamptz)
//     FK (tenant_id, envio_id) -> envio_sire(tenant_id, id). CHECK: mensaje de 1 a 500 caracteres; cod de 1 a 32. Maximo 200 por envio.
//   envio_confirmacion(id, tenant_id, cliente_id, periodo, libro, operacion, archivo_id NULL, sha256_zip bytea NULL, usuario_id uuid,
//     creada_en, expira_en, usada_en NULL, envio_id NULL)   un solo uso, 5 min, ligada a usuario, version y SHA-256 (R-5).
//     FK (tenant_id, usuario_id) -> membresia y (tenant_id, cliente_id) -> cliente.
//   tenant.escritura_sire boolean NOT NULL DEFAULT false: la bandera por estudio (P-6). Solo la cambia el super-admin.
//   compra_periodo.estado y venta_periodo.estado admiten tambien 'enviado' (P-10): CHECK ampliado.
//
// GRANTS (nadie mas que contapp_migrator, dueno; sin PUBLIC, contapp_app, contapp_platform ni contapp_auth)
//   envio_sire, envio_sire_error, envio_confirmacion: backend SELECT; worker SELECT (envio_confirmacion: ninguno). Nadie INSERT,
//   UPDATE ni DELETE directo: todo por las funciones. contapp_purgador (purga del cliente de 037, D-5): EXACTAMENTE SELECT, DELETE
//   en las tres tablas.
//   tenant.escritura_sire: ni backend, worker, platform ni app pueden actualizarla.
//
// FUNCIONES (SECURITY DEFINER de contapp_migrator, search_path = pg_catalog, pg_temp, sin EXECUTE para PUBLIC; mensajes de error
//   fijos: nunca RUC, SHA-256, ids ni texto del usuario). [T2] SQLSTATE:
//     42501 sin estudio, sin usuario (las del backend), miembro no activo o rol equivocado
//     P0002 cliente, confirmacion o envio inexistente o de OTRO estudio (la RLS lo oculta)   55000 cliente archivado
//     22023 entrada invalida    CA409 conflicto con `MESSAGE` = 'envio_sire: <motivo>'    CA422 dato confirmado distinto
//   public.envio_sire_preparar(p_cliente uuid, p_periodo char(6), p_libro text, p_operacion text, p_archivo uuid) -> uuid   [backend]
//     Crea la confirmacion (expira en 5 min, ligada al usuario, a la version y a su SHA-256, que sale de archivo_generado). Solo prueba
//     p_operacion = 'reemplazar' (T9b: `aceptar` y `preliminar` por D-17: periodo `generado`, salvo `preliminar` que tambien admite `enviado`; U-1/U-2). Orden: estudio y usuario (42501) -> cliente (P0002, 55000) -> entradas (22023) -> CA409 con motivo
//     escritura_apagada | envio_en_curso | version_no_vigente | formato_no_oficial (version provisional) | periodo_no_generado.
//     `envio_en_curso` = hay un envio NO FINAL (6 estados, P-11) del (cliente, periodo, libro), salvo un `incierto` verificado sin
//     coincidencia (`sin_coincidencia_en` no nulo, D-4): ese no cuenta y se puede preparar el reenvio.
//   public.envio_sire_confirmar(p_confirmacion uuid, p_sha256 bytea, p_periodo_escrito char(6)) -> uuid (envio_id)             [backend]
//     Consume la confirmacion y crea el envio `pendiente` (nom_archivo = nombre_zip de la version). Orden: estudio y usuario (42501) ->
//     confirmacion (P0002) -> CA409 confirmacion_ajena (otro usuario del estudio) | confirmacion_usada | confirmacion_vencida ->
//     CA422 sha256_distinto | periodo_escrito_distinto -> CA409 escritura_apagada | version_no_vigente | periodo_no_generado |
//     envio_en_curso. Si falla, la confirmacion NO se consume. Dos confirmar a la vez: uno gana, el otro CA409 (nunca 23505 ni 40P01).
//     REENVIO (D-4): si el unico no final es un `incierto` con `sin_coincidencia_en`, lo bloquea (FOR UPDATE), lo pasa a `cancelado` y
//     crea el nuevo `pendiente` en la MISMA transaccion; si falla algo, el `incierto` queda igual y la confirmacion no se consume; si el
//     `incierto` ya salio (coincidencia tardia, ahora en_proceso) -> CA409 envio_en_curso. Un `incierto` sin verificar bloquea.
//   public.envio_sire_transicionar(p_envio uuid, p_hacia text, p_cod text, p_ticket text, p_proxima timestamptz, p_errores jsonb)
//     -> text (estado resultante)                                                                                               [worker]
//     Unica via que cambia `estado`. Exige app.tenant_id (42501); envio de otro estudio P0002. Transiciones permitidas (D-3):
//       pendiente -> subiendo | cancelado;
//       subiendo -> en_proceso (con p_ticket) | incierto | rechazado (con p_errores) | requiere_no_domiciliados (solo operacion `preliminar`);
//       en_proceso y estado_desconocido -> en_proceso | con_errores (con p_errores) | sin_errores | estado_desconocido | sin_respuesta;
//       sin_respuesta -> en_proceso | con_errores | sin_errores | estado_desconocido;
//       incierto -> en_proceso (con p_ticket: hubo coincidencia) | incierto (sin ticket: sin coincidencia, fija `sin_coincidencia_en = now()`, D-4).
//     Desde un final, o una transicion no listada (p. ej. incierto -> cancelado): CA409 'transicion_invalida'.
//     p_hacia desconocido, p_ticket hostil (controles, mas de 64) o p_errores mal formado (no arreglo, mas de 200, elemento sin cod o con
//     mensaje vacio o de mas de 500): 22023 y no cambia nada. p_errores = [{cod, mensaje, linea?}]; se guardan en envio_sire_error.
//     `sin_errores` de una operacion `reemplazar` o `aceptar` (U-5) deja el periodo del libro en `enviado` en la MISMA transaccion
//     (compra_periodo o venta_periodo). `preliminar` y los otros estados no lo tocan.
//   auth.estudio_escritura_sire_fijar(p_token_hash bytea, p_tenant uuid, p_habilitada boolean) -> boolean (el valor nuevo)   [backend]
//     SECURITY DEFINER de contapp_auth, como auth.estudios_listar (036): sesion viva con alta en admin_plataforma y factor = 'verificado' (0112, H-T23-3)
//     (si no, 42501); tenant inexistente P0002; argumentos nulos 22023.
//
// AUDITORIA (D-1): cada funcion audita con `public.auditoria_registrar` en la misma transaccion que el cambio (si falla o se revierte, no
//   queda fila). `entidad` = tabla de origen (`envio_confirmacion` para preparar, `envio_sire` para el resto) y `entidad_id` = su id.
//   preparar -> envio.preparado · confirmar -> envio.confirmado (y envio.finalizado {estado: cancelado, motivo: reenvio} del incierto que
//   cancela) · transicionar -> envio.ticket_recibido (primer ticket de un reemplazo), envio.propuesta_aceptada / envio.preliminar_registrado
//   (ticket de esas operaciones), envio.incierto, envio.verificado (toda salida de incierto, sin_respuesta o estado_desconocido, y
//   incierto -> incierto), envio.finalizado {estado} (todo estado final) · auth.estudio_escritura_sire_fijar -> plataforma.escritura_cambiada
//   {habilitada}. `datos` sin RUC, SHA-256 completo, token ni texto de SUNAT. `auditoria_accion_valida` admite las 9 acciones.
//
// R-7 EN BD [T2] (ademas de los 409 del backend; cierra la carrera con confirmar): con un envio NO FINAL (los 6 de P-11, tambien un
//   `incierto` ya verificado sin coincidencia) del (cliente, periodo, libro),
//   (a) UPDATE de compra_periodo/venta_periodo que saque el estado de generado|enviado hacia abierto|revisado -> CA409 'envio_en_curso';
//   (b) INSERT en archivo_generado (otra version) -> CA409 'envio_en_curso'. Sin envio en curso, ambos siguen como hasta hoy.
//   Un envio `requiere_no_domiciliados` (final) no bloquea. El worker sigue sin poder escribir `enviado` directo: periodo_worker_acotado -> 42501.
//
// Siembra con el superusuario (pasa por triggers y FK) y limpieza con `session_replication_role = replica`.
import type { Pool } from "pg";
import { EscenarioArchivos, type DatosArchivo, type Libro } from "./archivos-soporte";
import type { ContappDb } from "./soporte";
import type { ClientePrueba } from "./trabajos-soporte";

export { PERIODO } from "./archivos-soporte";
export type { ClientePrueba, Libro };

export const TABLAS_ENVIO = ["envio_sire", "envio_sire_error", "envio_confirmacion"] as const;

export const ESTADOS_ENVIO = [
  "pendiente",
  "subiendo",
  "en_proceso",
  "con_errores",
  "sin_errores",
  "rechazado",
  "incierto",
  "sin_respuesta",
  "cancelado",
  "requiere_no_domiciliados",
  "estado_desconocido",
] as const;
export type EstadoEnvio = (typeof ESTADOS_ENVIO)[number];

/** P-11: los 6 estados no finales ocupan el unico parcial (R-2) y activan R-7; los 5 finales no. */
export const EN_CURSO: readonly EstadoEnvio[] = [
  "pendiente",
  "subiendo",
  "en_proceso",
  "incierto",
  "sin_respuesta",
  "estado_desconocido",
];
export const FINALES: readonly EstadoEnvio[] = [
  "con_errores",
  "sin_errores",
  "rechazado",
  "cancelado",
  "requiere_no_domiciliados",
];

export const FIRMAS = {
  preparar: "public.envio_sire_preparar(uuid,character,text,text,uuid)",
  confirmar: "public.envio_sire_confirmar(uuid,bytea,character)",
  transicionar: "public.envio_sire_transicionar(uuid,text,text,text,timestamp with time zone,jsonb)",
  bandera: "auth.estudio_escritura_sire_fijar(bytea,uuid,boolean)",
  // T10b (plan D-22, migracion 0108): el worker encola la siguiente consulta del ticket (programado, con su `disponible_desde`).
  encolarConsulta: "public.envio_sire_encolar_consulta(uuid,timestamp with time zone)",
} as const;

export const SQL = {
  preparar:
    "select public.envio_sire_preparar($1::uuid, $2::char(6), $3::text, $4::text, $5::uuid) as id",
  confirmar: "select public.envio_sire_confirmar($1::uuid, $2::bytea, $3::char(6)) as id",
  transicionar:
    "select public.envio_sire_transicionar($1::uuid, $2::text, $3::text, $4::text, $5::timestamptz, $6::jsonb) as estado",
  bandera: "select auth.estudio_escritura_sire_fijar($1::bytea, $2::uuid, $3::boolean) as habilitada",
  encolarConsulta:
    "select id, nuevo, estado, creado_en from public.envio_sire_encolar_consulta($1::uuid, $2::timestamptz)",
} as const;

export const ROLES_EXEC = [
  "contapp_backend",
  "contapp_worker",
  "contapp_app",
  "contapp_platform",
] as const;

/** `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip` (043): O=1, M=1, I=1 con filas y 0 sin operaciones. */
export function nombreOficial(ruc: string, periodo: string, libro: Libro, conFilas = true): string {
  const codLibro = libro === "compras" ? "080400" : "140400";
  return `LE${ruc}${periodo}00${codLibro}02${1}${conFilas ? 1 : 0}${1}2.zip`;
}

export type Resultado = { ok: true; rows: any[] } | { ok: false; code: string; message: string };

/** Una sentencia dentro de `withTenant` (se CONFIRMA si sale bien); el error de PG vuelve como dato. */
export async function correr(
  db: ContappDb,
  ctx: { tenantId: string; userId?: string },
  sql: string,
  valores: unknown[] = [],
): Promise<Resultado> {
  try {
    const rows = await db.withTenant(ctx, async (tx) => (await tx.query(sql, valores)).rows);
    return { ok: true, rows };
  } catch (e) {
    const x = e as { code?: string; message?: string };
    return { ok: false, code: String(x.code ?? "sin_codigo"), message: String(x.message ?? "") };
  }
}

/** `ok`, el SQLSTATE o, para los CA409/CA422, `CA409:motivo` (el texto tras `envio_sire: `). */
export function veredicto(r: Resultado): string {
  if (r.ok) return "ok";
  if (r.code === "CA409" || r.code === "CA422") {
    const m = /envio_sire:\s*([a-z0-9_]+)/.exec(r.message);
    return `${r.code}:${m ? m[1] : "sin_motivo"}`;
  }
  return r.code;
}

export interface Listo {
  c: ClientePrueba;
  archivo: DatosArchivo;
  usuario: string;
}

export interface OpcionesEnvio {
  periodo?: string;
  libro?: Libro;
  operacion?: "reemplazar" | "aceptar" | "preliminar";
  estado?: EstadoEnvio;
  numTicket?: string | null;
  archivoId?: string | null;
  creadoPor?: string;
  sha256?: Buffer | null;
  nomArchivo?: string | null;
  /** D-4: el `incierto` ya se verifico en SUNAT y no hubo coincidencia. */
  sinCoincidenciaEn?: Date | null;
}

export class EscenarioEnvios extends EscenarioArchivos {
  /** Enciende o apaga la bandera de escritura del estudio (superusuario). */
  async bandera(tenantId: string, valor: boolean): Promise<void> {
    await this.admin.query("update tenant set escritura_sire = $2 where id = $1", [tenantId, valor]);
  }

  /** Cliente con una version oficial (`provisional = false`) y el periodo del libro `generado` por `usuario`. */
  async listo(
    tenantId: string,
    usuario: string,
    o: { periodo?: string; libro?: Libro; provisional?: boolean; version?: number } = {},
  ): Promise<Listo> {
    const periodo = o.periodo ?? "202610";
    const libro = o.libro ?? "compras";
    const c = await this.cliente(tenantId);
    await this.periodoDe(libro, tenantId, c, periodo, "generado", usuario);
    const nombre = nombreOficial(c.ruc, periodo, libro);
    const archivo = await this.archivo(tenantId, c, usuario, {
      periodo,
      libro,
      version: o.version ?? 1,
      provisional: o.provisional ?? false,
      formatoId: libro === "compras" ? "RCE-ANEXO11" : "RVIE-ANEXO3",
      formatoVersion: o.provisional ? "0-provisional" : "1",
      nombreZip: nombre,
      nombreTxt: nombre.replace(/\.zip$/, ".txt"),
    });
    return { c, archivo, usuario };
  }

  /** Version nueva (siguiente) de la misma serie, sembrada saltando los triggers. */
  async otraVersion(tenantId: string, l: Listo, version: number): Promise<DatosArchivo> {
    const nombre = nombreOficial(l.c.ruc, l.archivo.periodo, l.archivo.libro);
    return this.archivo(tenantId, l.c, l.usuario, {
      periodo: l.archivo.periodo,
      libro: l.archivo.libro,
      version,
      provisional: false,
      formatoId: l.archivo.formatoId,
      formatoVersion: "1",
      nombreZip: nombre,
      nombreTxt: nombre.replace(/\.zip$/, ".txt"),
      sha256Zip: Buffer.alloc(32, version),
    });
  }

  /** Envio sembrado con el superusuario (sin pasar por las funciones). Devuelve su id. */
  async envio(tenantId: string, c: ClientePrueba | string, usuario: string, o: OpcionesEnvio = {}): Promise<string> {
    const operacion = o.operacion ?? "aceptar";
    const reemplazar = operacion === "reemplazar";
    // La columna sin_coincidencia_en solo se nombra si la prueba la pide (asi el resto no depende de ella).
    const sinCoincidencia = o.sinCoincidenciaEn !== undefined && o.sinCoincidenciaEn !== null;
    const r = await this.admin.query(
      `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado,
                               num_ticket, creado_por${sinCoincidencia ? ", sin_coincidencia_en" : ""})
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11${sinCoincidencia ? ", $12" : ""}) returning id`,
      [
        tenantId,
        typeof c === "string" ? c : c.id,
        o.periodo ?? "202610",
        o.libro ?? "compras",
        operacion,
        o.archivoId === undefined ? null : o.archivoId,
        o.sha256 === undefined ? (reemplazar ? Buffer.alloc(32, 7) : null) : o.sha256,
        o.nomArchivo === undefined ? (reemplazar ? "LE-sembrado.zip" : null) : o.nomArchivo,
        o.estado ?? "pendiente",
        o.numTicket === undefined ? null : o.numTicket,
        o.creadoPor ?? usuario,
        ...(sinCoincidencia ? [o.sinCoincidenciaEn] : []),
      ],
    );
    return r.rows[0].id as string;
  }

  /** Marca un `incierto` como verificado sin coincidencia (lo que deja `transicionar(incierto -> incierto)`), con el superusuario. */
  async marcarSinCoincidencia(id: string): Promise<void> {
    await this.admin.query("update envio_sire set sin_coincidencia_en = now() where id = $1", [id]);
  }

  async filaEnvio(id: string): Promise<Record<string, any> | undefined> {
    return (await this.admin.query("select * from envio_sire where id = $1", [id])).rows[0];
  }

  async confirmacion(id: string): Promise<Record<string, any> | undefined> {
    return (await this.admin.query("select * from envio_confirmacion where id = $1", [id])).rows[0];
  }

  async errores(envioId: string): Promise<{ cod: string; mensaje: string; linea: number | null }[]> {
    return (
      await this.admin.query(
        "select cod, mensaje, linea from envio_sire_error where envio_id = $1 order by creado_en, id",
        [envioId],
      )
    ).rows;
  }

  async estadoPeriodoDe(libro: Libro, tenantId: string, clienteId: string, periodo: string): Promise<string | null> {
    const tabla = libro === "compras" ? "compra_periodo" : "venta_periodo";
    const r = await this.admin.query(
      `select estado from ${tabla} where tenant_id = $1 and cliente_id = $2 and periodo = $3`,
      [tenantId, clienteId, periodo],
    );
    return r.rows[0]?.estado ?? null;
  }

  /** Confirmacion sembrada ya vencida (creada hace 10 min, vencio hace 5), con los datos de `l`. */
  async confirmacionVencida(tenantId: string, l: Listo): Promise<string> {
    const r = await this.admin.query(
      `insert into envio_confirmacion (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, usuario_id,
                                       creada_en, expira_en)
       values ($1, $2, $3, $4, 'reemplazar', $5, $6, $7, now() - interval '10 minutes', now() - interval '5 minutes')
       returning id`,
      [tenantId, l.c.id, l.archivo.periodo, l.archivo.libro, l.archivo.id, l.archivo.sha256Zip, l.usuario],
    );
    return r.rows[0].id as string;
  }

  override async limpiar(): Promise<void> {
    const t = [...this.ea.estudios];
    const c = await this.admin.connect();
    try {
      await c.query("SET session_replication_role = replica");
      for (const tabla of ["envio_sire_error", "envio_confirmacion", "envio_sire"]) {
        await c.query(`delete from ${tabla} where tenant_id = any($1::uuid[])`, [t]).catch(() => undefined);
      }
    } finally {
      c.release(true);
    }
    await super.limpiar();
  }
}

export type PoolAdmin = Pool;
