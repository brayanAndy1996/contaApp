// Soporte de las pruebas de BD de la spec 035 (T3, rojo). No es una prueba (no termina en .spec.ts).
// Siembra cruces, ventas y trabajos con el superusuario (MIGRATIONS_DATABASE_URL: pasa por los triggers y las FK, no por RLS ni grants) y
// llama a la funcion acotada como el worker dentro de `withTenant`. Al final borra todo con `session_replication_role = replica` (las
// tablas son de solo insercion). Datos sinteticos: sin RUC ni nombres reales.
//
// CONTRATO QUE FIJAN LAS PRUEBAS DE T3 (T9 lo implementa en la migracion 0089; plan 035, Contratos: BD). Donde el plan deja abierto un
// detalle, la decision de T3 esta marcada con [T3]:
//   Tablas (0089), solo de insercion:
//     venta_cruce(id, tenant_id, cliente_id, periodo char(6), trabajo_id, ejecutado_en, emitidos int, vigentes int, anulados int)
//     venta_cruce_emitido(id, tenant_id, cruce_id, tipo, serie, numero, clave, fecha_emision date, tipo_doc_receptor, doc_receptor,
//       nombre_receptor, moneda, tipo_cambio NUMERIC(7,3), base_gravada, igv, exonerada, inafecta, isc, icbper, otros NUMERIC(14,2) NULL,
//       total NUMERIC(14,2) NOT NULL, estado, fuente)
//     [T3] `id` uuid_v7 como clave primaria de ambas (el plan no lo nombra; el resto de las tablas de solo insercion lo llevan).
//     [T3] `trabajo_id` y `cruce_id`: uuid; `trabajo_id` admite NULL como `prorrata_obtencion`; sin FK a `job_registro`.
//     Backend solo SELECT; worker y los demas roles nada; nadie INSERT, UPDATE ni DELETE directo; UPDATE y DELETE rechazados por
//     trigger (42501) salvo superusuario. RLS ENABLE + FORCE, politica `tenant_isolation` FOR ALL por `app.tenant_id`.
//   Funcion (0089), `select public.venta_cruce_registrar($1::uuid, $2::char(6), $3::uuid, $4::jsonb)`, SECURITY DEFINER de
//   contapp_migrator, EXECUTE solo contapp_worker; exige app.tenant_id (42501); devuelve el uuid del encabezado nuevo:
//     [T3] p_emitidos = arreglo de objetos en snake_case con EXACTAMENTE las columnas de `venta_cruce_emitido` salvo los ids:
//          tipo, serie, numero, clave, fecha_emision (AAAA-MM-DD), tipo_doc_receptor (o null), doc_receptor, nombre_receptor (o null),
//          moneda (PEN|USD), tipo_cambio (cadena de hasta 3 decimales o null), base_gravada, igv, exonerada, inafecta, isc, icbper,
//          otros (cadenas de hasta 2 decimales con signo, o null), total (cadena; obligatoria), estado (vigente|anulado),
//          fuente (portal|sistema_propio). `clave` la entrega el worker (claveNormalizada), la funcion no la recalcula.
//     [T3] los conteos del encabezado los cuenta la funcion: emitidos = filas, vigentes y anulados por `estado`.
//     [T3] auditoria `ventas.cruce_ejecutado`: actor trabajo (app.trabajo_id), cliente, entidad `venta_cruce`, entidad_id = el
//          encabezado, datos solo conteos: claves dentro de {periodo, emitidos, vigentes, anulados} y las tres de conteo presentes.
//   SQLSTATE: sin estudio o rol de la app equivocado: 42501; cliente ajeno o inexistente: P0002; entradas invalidas (no es arreglo,
//   mas de 20 000, fila con campo invalido, periodo mal formado): 22023; en todo rechazo no se escribe nada. Nunca toca `venta`.
import { randomUUID } from "node:crypto";
import { EscenarioAuditoria } from "./auditoria-soporte";
import type { ClientePrueba } from "./trabajos-soporte";
import {
  barrera,
  codigoDe,
  comoRolSql,
  conExecute,
  infoFuncion,
  llamar,
  llamarOk,
  ROLES_APP,
  ROLES_FUNCION,
  type Llamada,
} from "./reglas-importacion-soporte";

export {
  barrera,
  codigoDe,
  comoRolSql,
  conExecute,
  infoFuncion,
  llamar,
  llamarOk,
  ROLES_APP,
  ROLES_FUNCION,
};
export type { ClientePrueba, Llamada };

export const TABLAS_CRUCE = ["venta_cruce", "venta_cruce_emitido"] as const;

export const ACCIONES_CRUCE = [
  "ventas.cruce_solicitado",
  "ventas.cruce_ejecutado",
] as const;

/** Firma (regprocedure) de la funcion de 0089 y unico rol de la app que la ejecuta. */
export const FIRMA = "venta_cruce_registrar(uuid,character,uuid,jsonb)";
export const EJECUTA = "contapp_worker";
export const SQL_REGISTRAR =
  "select public.venta_cruce_registrar($1::uuid, $2::char(6), $3::uuid, $4::jsonb) as id";

/**
 * Funcion de 0089 para la auditoria de la SOLICITUD del cruce (la llama el backend; ningun rol del backend escribe en `auditoria`):
 * `venta_cruce_auditar_solicitud(p_cliente uuid, p_periodo character) RETURNS void`, SECURITY DEFINER de contapp_migrator, EXECUTE solo
 * contapp_backend; llama a `auditoria_registrar` con `ventas.cruce_solicitado`, actor usuario (`app.user_id`) y datos `{periodo}`.
 */
export const FIRMA_AUDITAR = "venta_cruce_auditar_solicitud(uuid,character)";
export const EJECUTA_AUDITAR = "contapp_backend";
export const SQL_AUDITAR =
  "select public.venta_cruce_auditar_solicitud($1::uuid, $2::char(6))";
export const ACCION_SOLICITADA = "ventas.cruce_solicitado";

export const TIPO_TRABAJO = "sol.ventas.cruzar";
export const TOPE = 20_000;

/** Valores reconocibles para buscar filtraciones en la auditoria: documento y nombre del receptor, montos. */
export const CANARIO = {
  docReceptor: "20999888777",
  nombre: "NOMBRE-CANARIO-035",
  total: "7654321.09",
  base: "6486712.28",
  igv: "1167609.82",
} as const;

// ---- Cargas utiles -------------------------------------------------------------------------------------------------------------
export interface OpcionesEmitido {
  tipo?: string;
  serie?: string;
  numero?: string;
  clave?: string;
  fecha?: string;
  tipoDocReceptor?: string | null;
  docReceptor?: string;
  nombreReceptor?: string | null;
  moneda?: "PEN" | "USD";
  tipoCambio?: string | null;
  baseGravada?: string | null;
  igv?: string | null;
  exonerada?: string | null;
  inafecta?: string | null;
  isc?: string | null;
  icbper?: string | null;
  otros?: string | null;
  total?: string | null;
  estado?: "vigente" | "anulado";
  fuente?: "portal" | "sistema_propio";
}

/** `serie-numero` en la clave que calcula el dominio: `tipo|SERIE|numero sin ceros a la izquierda`. */
export const claveDe = (tipo: string, serie: string, numero: string): string =>
  `${tipo}|${serie.toUpperCase()}|${numero.replace(/^0+(?=.)/, "")}`;

/** Un emitido de `p_emitidos` (snake_case; montos como cadenas decimales). Por omision, la boleta B001-291 del caso real. */
export function emitido(o: OpcionesEmitido = {}): Record<string, unknown> {
  const tipo = o.tipo ?? "03";
  const serie = o.serie ?? "B001";
  const numero = o.numero ?? "291";
  const pick = <T>(v: T | null | undefined, def: T | null): T | null =>
    v === undefined ? def : v;
  return {
    tipo,
    serie,
    numero,
    clave: o.clave ?? claveDe(tipo, serie, numero),
    fecha_emision: o.fecha ?? "2026-10-15",
    tipo_doc_receptor: pick(o.tipoDocReceptor, "1"),
    doc_receptor: o.docReceptor ?? "12345678",
    nombre_receptor: pick(o.nombreReceptor, "Cliente de prueba"),
    moneda: o.moneda ?? "PEN",
    tipo_cambio: pick(o.tipoCambio, null),
    base_gravada: pick(o.baseGravada, "100.00"),
    igv: pick(o.igv, "18.00"),
    exonerada: pick(o.exonerada, "0.00"),
    inafecta: pick(o.inafecta, "0.00"),
    isc: pick(o.isc, null),
    icbper: pick(o.icbper, null),
    otros: pick(o.otros, null),
    total: pick(o.total, "118.00"),
    estado: o.estado ?? "vigente",
    fuente: o.fuente ?? "portal",
  };
}

/** `n` emitidos distintos (numeros 1..n de la serie F001) para las pruebas de cantidad. */
export const variosEmitidos = (n: number): Record<string, unknown>[] =>
  Array.from({ length: n }, (_, i) =>
    emitido({
      tipo: "01",
      serie: "F001",
      numero: String(i + 1),
      fuente: i % 2 === 0 ? "portal" : "sistema_propio",
    }),
  );

export interface ArgsRegistrar {
  periodo?: string;
  emitidos?: unknown;
}

/** Los parametros de la funcion: por omision el periodo 202610 y un solo emitido (B001-291). `emitidos: null` va como NULL SQL. */
export function argsRegistrar(
  c: ClientePrueba | string,
  trabajo: string | null,
  a: ArgsRegistrar = {},
): unknown[] {
  const emitidos = a.emitidos === undefined ? [emitido()] : a.emitidos;
  return [
    typeof c === "string" ? c : c.id,
    a.periodo ?? "202610",
    trabajo,
    emitidos === null ? null : JSON.stringify(emitidos),
  ];
}

// ---- Filas ---------------------------------------------------------------------------------------------------------------------
export interface FilaCruce {
  id: string;
  tenant_id: string;
  cliente_id: string;
  periodo: string;
  trabajo_id: string | null;
  ejecutado_en: Date;
  emitidos: number;
  vigentes: number;
  anulados: number;
}
export interface FilaEmitido {
  id: string;
  tenant_id: string;
  cruce_id: string;
  tipo: string;
  serie: string;
  numero: string;
  clave: string;
  fecha_emision: Date;
  /** `fecha_emision` como AAAA-MM-DD (sin depender de la zona horaria). */
  fecha_txt: string;
  tipo_doc_receptor: string | null;
  doc_receptor: string;
  nombre_receptor: string | null;
  moneda: string;
  tipo_cambio: string | null;
  base_gravada: string | null;
  igv: string | null;
  exonerada: string | null;
  inafecta: string | null;
  isc: string | null;
  icbper: string | null;
  otros: string | null;
  total: string;
  estado: string;
  fuente: string;
}

export interface OpcionesCruceSembrado {
  periodo?: string;
  trabajoId?: string | null;
  emitidos?: Record<string, unknown>[];
}

/** Tablas que la funcion nunca debe tocar: ventas y sus acompanantes. */
const TABLAS_AJENAS = [
  "venta",
  "venta_exclusion",
  "venta_periodo",
  "propuesta",
] as const;

export class EscenarioCruce extends EscenarioAuditoria {
  /** Trabajo `sol.ventas.cruzar` en ejecucion del cliente (creado por el contador del estudio). */
  async jobCruce(
    tenantId: string,
    c: ClientePrueba,
    o: { periodo?: string; estado?: string } = {},
  ): Promise<string> {
    return this.job(tenantId, c, {
      tipo: TIPO_TRABAJO,
      cola: "sol",
      canal: "sol",
      estado: o.estado ?? "ejecutando",
      parametros: { periodo: o.periodo ?? "202610" },
      creadoPor: await this.usuarioDe(tenantId),
    });
  }

  /**
   * Cruce sembrado con el superusuario, SIN pasar por la funcion: el encabezado y una fila por emitido (por omision, dos). Devuelve
   * el id del encabezado.
   */
  async cruce(
    tenantId: string,
    c: ClientePrueba | string,
    o: OpcionesCruceSembrado = {},
  ): Promise<string> {
    const clienteId = typeof c === "string" ? c : c.id;
    const emitidos = o.emitidos ?? [
      emitido(),
      emitido({ tipo: "07", serie: "BC01", numero: "7", total: "-118.00" }),
    ];
    const vigentes = emitidos.filter((e) => e.estado === "vigente").length;
    const r = await this.admin.query(
      `insert into venta_cruce (tenant_id, cliente_id, periodo, trabajo_id, emitidos, vigentes, anulados)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [
        tenantId,
        clienteId,
        o.periodo ?? "202610",
        o.trabajoId ?? null,
        emitidos.length,
        vigentes,
        emitidos.length - vigentes,
      ],
    );
    const id = r.rows[0].id as string;
    for (const e of emitidos) await this.fila(tenantId, id, e);
    return id;
  }

  /** Una fila de `venta_cruce_emitido` con el superusuario (para las pruebas de las tablas). Devuelve su id. */
  async fila(
    tenantId: string,
    cruceId: string,
    e: Record<string, unknown>,
  ): Promise<string> {
    const r = await this.admin.query(
      `insert into venta_cruce_emitido (tenant_id, cruce_id, tipo, serie, numero, clave, fecha_emision, tipo_doc_receptor, doc_receptor,
         nombre_receptor, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, estado, fuente)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) returning id`,
      [
        tenantId,
        cruceId,
        e.tipo,
        e.serie,
        e.numero,
        e.clave,
        e.fecha_emision,
        e.tipo_doc_receptor,
        e.doc_receptor,
        e.nombre_receptor,
        e.moneda,
        e.tipo_cambio,
        e.base_gravada,
        e.igv,
        e.exonerada,
        e.inafecta,
        e.isc,
        e.icbper,
        e.otros,
        e.total,
        e.estado,
        e.fuente,
      ],
    );
    return r.rows[0].id as string;
  }

  async cruces(clienteId: string, periodo?: string): Promise<FilaCruce[]> {
    return (
      await this.admin.query(
        `select * from venta_cruce where cliente_id = $1 and ($2::text is null or periodo = $2) order by ejecutado_en, id`,
        [clienteId, periodo ?? null],
      )
    ).rows as FilaCruce[];
  }

  async emitidosDe(cruceId: string): Promise<FilaEmitido[]> {
    return (
      await this.admin.query(
        `select e.*, to_char(e.fecha_emision, 'YYYY-MM-DD') as fecha_txt from venta_cruce_emitido e where e.cruce_id = $1
          order by e.tipo, e.serie, e.numero`,
        [cruceId],
      )
    ).rows as FilaEmitido[];
  }

  /** Total de filas de las dos tablas del cliente (para comprobar «sin cambios»). */
  async totales(clienteId: string): Promise<Record<string, number>> {
    const enc = await this.admin.query(
      "select count(*)::int as n from venta_cruce where cliente_id = $1",
      [clienteId],
    );
    const fil = await this.admin.query(
      `select count(*)::int as n from venta_cruce_emitido
        where cruce_id in (select id from venta_cruce where cliente_id = $1)`,
      [clienteId],
    );
    return { venta_cruce: enc.rows[0].n, venta_cruce_emitido: fil.rows[0].n };
  }

  /** Total de filas del estudio en las dos tablas (incluye las de otros clientes). */
  async totalesDelEstudio(tenantId: string): Promise<Record<string, number>> {
    const salida: Record<string, number> = {};
    for (const t of TABLAS_CRUCE)
      salida[t] = Number(
        (
          await this.admin.query(
            `select count(*)::int as n from ${t} where tenant_id = $1`,
            [tenantId],
          )
        ).rows[0].n,
      );
    return salida;
  }

  /** Cuenta de filas del estudio en las tablas de ventas que la funcion no debe tocar. */
  async contadoresAjenos(tenantId: string): Promise<Record<string, number>> {
    const salida: Record<string, number> = {};
    for (const t of TABLAS_AJENAS)
      salida[t] = Number(
        (
          await this.admin.query(
            `select count(*)::int as n from ${t} where tenant_id = $1`,
            [tenantId],
          )
        ).rows[0].n,
      );
    return salida;
  }

  override async limpiar(): Promise<void> {
    const t = [...this.ea.estudios];
    const c = await this.admin.connect();
    try {
      await c.query("SET session_replication_role = replica");
      for (const tabla of ["venta_cruce_emitido", "venta_cruce"])
        await c
          .query(`delete from ${tabla} where tenant_id = any($1::uuid[])`, [t])
          .catch(() => undefined);
    } finally {
      c.release(true);
    }
    await super.limpiar();
  }
}

export const idNuevo = (): string => randomUUID();
