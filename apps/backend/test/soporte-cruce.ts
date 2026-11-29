/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y cuerpos JSON dinámicos en pruebas */
// Soporte de las pruebas HTTP de la spec 035 (T5, rojo): cruce de ventas con los emitidos en SOL. Encima de `soporte-ventas.ts`.
// Siembra un cruce llamando a `venta_cruce_registrar` con la conexión del worker (`contapp_worker`, dentro de `withTenant` con el trabajo),
// como lo hace el procesador de T10; el backend nunca la llama. Siembra además el estado del periodo y las exclusiones por SQL con la
// conexión de migraciones, y borra las dos tablas nuevas al cerrar con `session_replication_role = replica` (son de solo inserción).
// No es una prueba ni código de producción. Datos sintéticos: ningún RUC ni documento real.
//
// CONTRATO DE BD QUE ASUME LA SIEMBRA (plan 035, «Contratos: BD», 0089; el mismo de `tests/aislamiento/venta-cruce-soporte.ts`, T3):
//  - `venta_cruce(id, tenant_id, cliente_id, periodo, trabajo_id, ejecutado_en, emitidos, vigentes, anulados)`.
//  - `venta_cruce_emitido(…)` con los montos en NUMERIC(14,2) (nulo si SOL no lo da) y `tipo_cambio` NUMERIC(7,3).
//  - `public.venta_cruce_registrar(p_cliente uuid, p_periodo char(6), p_trabajo uuid, p_emitidos jsonb) -> uuid` (EXECUTE solo contapp_worker).
// Hasta que T9 cree la migración 0089, sembrar da 42883 (función ausente) o 42P01: `sembrarCruce` devuelve un id inventado y la prueba
// falla en la RUTA (404 de ruta inexistente), no aquí: el rojo dice «ruta ausente», no «falta una migración».
import { randomUUID } from "node:crypto";
import { createDb } from "@contapp/db";
import {
  abrirBancoVentas,
  base,
  cuerpoVenta,
  fila,
  PERIODO,
  type Actor,
  type BancoVentas,
  type Estudio,
  type FilaV,
} from "./soporte-ventas.js";

export { base, cuerpoVenta, fila, PERIODO };
export type { Actor, BancoVentas, Estudio, FilaV };

export const TIPO_TRABAJO = "sol.ventas.cruzar";
export const ACCIONES_035 = [
  "ventas.cruce_solicitado",
  "ventas.cruce_ejecutado",
] as const;
export const NO_ENCONTRADO = { codigo: "no_encontrado" };
export const PERMISO_DENEGADO = { codigo: "permiso_denegado" };

/** Ruta del cruce de un cliente y periodo (D-6). */
export const rutaCruce = (clienteId: string, periodo = PERIODO): string =>
  `${base(clienteId, periodo)}/cruce-sol`;

/** Valores reconocibles para buscar filtraciones en logs, errores y auditoría (CA-8). */
export const CANARIO = {
  docReceptor: "20999888777",
  nombre: "NOMBRE-CANARIO-035-Zq",
  total: "7654321.09",
  base: "6486712.28",
  igv: "1167609.82",
  clave: "CANARIO-SOL-clave",
} as const;

/** Clave de comparación que calcula el dominio: `tipo|SERIE|número sin ceros a la izquierda`. */
export const claveDe = (tipo: string, serie: string, numero: string): string =>
  `${tipo}|${serie.toUpperCase()}|${numero.replace(/^0+(?=.)/, "")}`;

export interface OpcionesEmitido {
  tipo?: string;
  serie?: string;
  numero?: string;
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
  total?: string;
  estado?: "vigente" | "anulado";
  fuente?: "portal" | "sistema_propio";
}

/** Un emitido de `p_emitidos` (snake_case, montos como cadenas). Por omisión, la boleta B001-291 de S/ 118.00 (100 + 18) del caso real. */
export function emitido(o: OpcionesEmitido = {}): Record<string, unknown> {
  const tipo = o.tipo ?? "03";
  const serie = o.serie ?? "B001";
  const numero = o.numero ?? "291";
  const dado = <T>(v: T | null | undefined, def: T | null): T | null =>
    v === undefined ? def : v;
  return {
    tipo,
    serie,
    numero,
    clave: claveDe(tipo, serie, numero),
    fecha_emision: o.fecha ?? "2026-10-04",
    tipo_doc_receptor: dado(o.tipoDocReceptor, "1"),
    doc_receptor: o.docReceptor ?? "12345678",
    nombre_receptor: dado(o.nombreReceptor, "Cliente de prueba"),
    moneda: o.moneda ?? "PEN",
    tipo_cambio: dado(o.tipoCambio, null),
    base_gravada: dado(o.baseGravada, "100.00"),
    igv: dado(o.igv, "18.00"),
    exonerada: dado(o.exonerada, "0.00"),
    inafecta: dado(o.inafecta, "0.00"),
    isc: dado(o.isc, "0.00"),
    icbper: dado(o.icbper, "0.00"),
    otros: dado(o.otros, "0.00"),
    total: o.total ?? "118.00",
    estado: o.estado ?? "vigente",
    fuente: o.fuente ?? "portal",
  };
}

/** Lo emitido del caso real: B001-290, B001-291 y B001-292 (la 291 no está en la propuesta que siembra `conPropuesta`). */
export const emitidosCaso291 = (): Record<string, unknown>[] => [
  emitido({ numero: "290" }),
  emitido({ numero: "291" }),
  emitido({
    numero: "292",
    fecha: "2026-10-06",
    baseGravada: "50.00",
    igv: "9.00",
    total: "59.00",
  }),
];

export interface BancoCruce {
  v: BancoVentas;
  /**
   * Un cruce sembrado como lo haría el trabajo: la función `venta_cruce_registrar` con el rol del worker. Devuelve el id del encabezado.
   * Con `ventanaMs` se adelanta o atrasa el encabezado respecto de otro (el más reciente es el que lee el GET).
   */
  sembrarCruce(
    tenantId: string,
    clienteId: string,
    emitidos: Record<string, unknown>[],
    o?: { periodo?: string },
  ): Promise<string>;
  /** Estado del periodo de ventas por SQL (`abierto`, `revisado` o `generado`). */
  estadoVentas(
    tenantId: string,
    clienteId: string,
    estado: "abierto" | "revisado" | "generado",
    usuarioId: string,
    periodo?: string,
  ): Promise<void>;
  /** Una exclusión de la venta (012b) por SQL. */
  excluir(
    tenantId: string,
    clienteId: string,
    ventaId: string,
    usuarioId: string,
    periodo?: string,
  ): Promise<void>;
  /** Trabajos `sol.ventas.cruzar` EN COLA del cliente (los sembrados por `sembrarCruce` están `ejecutando`), del más antiguo al más reciente. */
  trabajosCruce(tenantId: string, clienteId: string): Promise<any[]>;
  /** Encabezados de `venta_cruce` del cliente. */
  crucesBd(clienteId: string, periodo?: string): Promise<any[]>;
  /** Cuenta de filas de `venta_cruce_emitido` del cliente. */
  filasCruceBd(clienteId: string): Promise<number>;
  /** Filas de `auditoria` del estudio con esa acción, de la más antigua a la más reciente. */
  auditoriaDe(tenantId: string, accion: string): Promise<any[]>;
  /** Todo el texto de `auditoria` del estudio (acción y datos): para buscar canarios. */
  textoAuditoria(tenantId: string): Promise<string>;
  /** Lo que un POST rechazado no debe cambiar: trabajos, cruces y ventas del cliente. */
  foto(tenantId: string, clienteId: string): Promise<unknown>;
  /** `FilaV` lista para `POST …/ventas` a partir de un `EmitidoDto` (la tarjeta de D-8: componentes `null` → `"0.00"`). */
  ventaDesde(dto: any): Record<string, unknown>;
  cerrar(): Promise<void>;
}

export async function abrirBancoCruce(): Promise<BancoCruce> {
  const v = await abrirBancoVentas();
  const sql = v.b.sql;
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url)
    throw new Error(
      "falta MIGRATIONS_DATABASE_URL para las pruebas del cruce con SOL",
    );
  const worker = createDb({ rolApp: "contapp_worker", url, poolMax: 2 });
  const admin = createDb({ rolApp: "contapp_backend", url, poolMax: 2 });
  const tenants: string[] = [];

  const banco: BancoCruce = {
    v,
    sembrarCruce: async (tenantId, clienteId, emitidos, o = {}) => {
      // Un trabajo `ejecutando` del estudio (la función toma de él el actor de la auditoría) con una clave de dedupe propia: no choca
      // con el trabajo que encola el POST de la prueba.
      const periodo = o.periodo ?? PERIODO;
      const trabajo = (
        await sql(
          `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por, max_intentos)
           select $1, c.id, c.ruc, $3, 'sol', 'sol', 'interactivo', 'ejecutando', jsonb_build_object('periodo', $4::text),
                  sha256(convert_to($5, 'UTF8')), null, 3
             from cliente c where c.id = $2 returning id`,
          [
            tenantId,
            clienteId,
            TIPO_TRABAJO,
            periodo,
            `siembra-035-${randomUUID()}`,
          ],
        )
      )[0].id as string;
      try {
        return await worker.withTenant(
          { tenantId, trabajoId: trabajo },
          async (tx) => {
            const r = await tx.query(
              "select public.venta_cruce_registrar($1::uuid, $2::char(6), $3::uuid, $4::jsonb) as id",
              [clienteId, periodo, trabajo, JSON.stringify(emitidos)],
            );
            return r.rows[0].id as string;
          },
        );
      } catch (e) {
        const code = (e as { code?: string }).code;
        // 42883 función ausente · 42P01 tabla ausente (0089 aún sin migrar): el rojo debe decir «ruta ausente», no «falta la migración».
        if (code === "42883" || code === "42P01") return randomUUID();
        throw e;
      }
    },
    estadoVentas: async (
      tenantId,
      clienteId,
      estado,
      usuarioId,
      periodo = PERIODO,
    ) => {
      await sql(
        `insert into venta_periodo (tenant_id, cliente_id, periodo, estado, marcado_por, marcado_en)
         values ($1, $2, $3, $4, $5, now())
         on conflict (tenant_id, cliente_id, periodo) do update set estado = excluded.estado,
           marcado_por = excluded.marcado_por, marcado_en = excluded.marcado_en`,
        [tenantId, clienteId, periodo, estado, usuarioId],
      );
    },
    excluir: async (
      tenantId,
      clienteId,
      ventaId,
      usuarioId,
      periodo = PERIODO,
    ) => {
      await sql(
        `insert into venta_exclusion (tenant_id, cliente_id, periodo, venta_id, motivo, excluida_por)
         values ($1, $2, $3, $4, 'Descuadrada en el SIRE', $5)`,
        [tenantId, clienteId, periodo, ventaId, usuarioId],
      );
    },
    trabajosCruce: async (tenantId, clienteId) =>
      (await sql(
        "select * from job_registro where tenant_id = $1 and cliente_id = $2 and tipo = $3 and estado = 'en_cola' order by creado_en, id",
        [tenantId, clienteId, TIPO_TRABAJO],
      )) as any[],
    crucesBd: async (clienteId, periodo) => {
      try {
        return await sql(
          `select id, periodo, trabajo_id, emitidos::int as emitidos, vigentes::int as vigentes, anulados::int as anulados
             from venta_cruce where cliente_id = $1 and ($2::text is null or periodo = $2) order by ejecutado_en, id`,
          [clienteId, periodo ?? null],
        );
      } catch (e) {
        if ((e as { code?: string }).code === "42P01") return [];
        throw e;
      }
    },
    filasCruceBd: async (clienteId) => {
      try {
        const r = await sql(
          "select count(*)::int as n from venta_cruce_emitido where cruce_id in (select id from venta_cruce where cliente_id = $1)",
          [clienteId],
        );
        return Number(r[0].n);
      } catch (e) {
        if ((e as { code?: string }).code === "42P01") return 0;
        throw e;
      }
    },
    auditoriaDe: (tenantId, accion) =>
      sql(
        `select accion, actor_tipo, usuario_id, cliente_id, entidad, entidad_id, datos from auditoria
          where tenant_id = $1 and accion = $2 order by ocurrida_en, id`,
        [tenantId, accion],
      ),
    textoAuditoria: async (tenantId) =>
      (
        await sql(
          "select coalesce(string_agg(accion || ' ' || coalesce(datos::text, ''), ' '), '') as t from auditoria where tenant_id = $1",
          [tenantId],
        )
      )[0].t as string,
    foto: async (tenantId, clienteId) => ({
      trabajos: (await banco.trabajosCruce(tenantId, clienteId)).length,
      cruces: await banco.crucesBd(clienteId),
      filas: await banco.filasCruceBd(clienteId),
      ventas: await v.ventas(clienteId),
      conteo: await v.conteo(clienteId),
    }),
    ventaDesde: (d) => ({
      tipo: d.tipo,
      serie: d.serie,
      numero: d.numero,
      tipoDocContraparte: d.tipoDocReceptor ?? "0",
      docContraparte: d.docReceptor,
      fechaEmision: d.fechaEmision,
      moneda: d.moneda,
      ...(d.tipoCambio === null || d.tipoCambio === undefined
        ? {}
        : { tipoCambio: d.tipoCambio }),
      baseGravada: d.baseGravada ?? "0.00",
      igv: d.igv ?? "0.00",
      exonerada: d.exonerada ?? "0.00",
      inafecta: d.inafecta ?? "0.00",
      isc: d.isc ?? "0.00",
      icbper: d.icbper ?? "0.00",
      otros: d.otros ?? "0.00",
      total: d.total,
    }),
    cerrar: async () => {
      try {
        if (tenants.length > 0) {
          const c = await admin.pool.connect();
          try {
            await c.query("SET session_replication_role = replica");
            // Tablas de solo inserción de 035, de la hija a la madre, antes de que `v.cerrar()` borre clientes y estudios.
            const borrar = [
              "delete from venta_cruce_emitido where tenant_id = any($1::uuid[])",
              "delete from venta_cruce where tenant_id = any($1::uuid[])",
            ];
            for (const texto of borrar)
              await c.query(texto, [tenants]).catch(() => undefined);
          } finally {
            c.release(true); // se destruye: no vuelve al pool con session_replication_role = replica
          }
        }
        await v.cerrar();
      } finally {
        await worker.close();
        await admin.close();
      }
    },
  };
  // Los estudios que abre `v.estudio()` se rastrean aquí para borrar el cruce antes que el cliente.
  const abrirEstudio = v.estudio.bind(v);
  v.estudio = async () => {
    const e = await abrirEstudio();
    tenants.push(e.tenantId);
    return e;
  };
  return banco;
}
