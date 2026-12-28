/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y cuerpos JSON dinámicos en pruebas */
// Soporte de las pruebas HTTP de la spec 059b (C5): corregir ventas, ponerlas en 0.00, volver al original y versiones.
// No es una prueba ni código de producción. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
//
// CONTRATO que fijan (lo implementa C6; cuerpos en `packages/shared/src/ventas/correccion.ts`):
//  - `POST …/ventas/:ventaId/corregir` { versionBase, montos (7) }, `POST …/cero` y `POST …/original` { versionBase } → 200 `VentaDto`.
//  - `POST …/ventas/:ventaId/corregir/vista` { montos } → 200 { antes, despues, bloqueos, avisos }; no escribe nada.
//  - `GET …/ventas/:ventaId/versiones` → 200 `VersionesVenta`.
//  - 400 `{ codigo: "solicitud_invalida" }` (cuerpo) y `{ codigo: "sin_cambios" }`; 409 `{ codigo: "venta_excluida" |
//    "venta_en_dolares" | "version_obsoleta" }` (sin más campos, como el resto de ventas).
// Siembra de `venta_version` (0115; columnas de `tests/aislamiento/venta-version-tablas-059b.spec.ts`) por SQL.
import { base, PERIODO, type BancoVentas, type FilaV } from "./soporte-ventas.js";

// Spec 060a (R-6): los componentes pasan de 7 a 12, todos obligatorios en el cuerpo de corregir (por eso cambia este soporte).
export const COMPONENTES = [
  "baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap",
  "icbper", "otros",
] as const;
export type Componentes = Record<(typeof COMPONENTES)[number], string>;
export type Montos8 = Componentes & { total: string };

/** Los 12 componentes del cuerpo: 0.00 salvo lo que se pida. */
export const componentes = (o: Partial<Componentes> = {}): Componentes => ({
  baseGravada: "0.00",
  igv: "0.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
  ...o,
});
/** Los 13 montos de una respuesta, con su total. */
export const montos8 = (total: string, o: Partial<Componentes> = {}): Montos8 => ({ ...componentes(o), total });
export const CERO = montos8("0.00");

/** 202610 de CA: F001-10 1000.00 + 180.00; F001-11 200.00 + 36.00; F001-12 500.00 + 90.00; B001-20 exonerada 300.00. */
export const F001_10 = montos8("1180.00", { baseGravada: "1000.00", igv: "180.00" });
export const F001_11 = montos8("236.00", { baseGravada: "200.00", igv: "36.00" });
export const F001_12 = montos8("590.00", { baseGravada: "500.00", igv: "90.00" });
/** CA-6: F001-12 corregida. */
export const F001_12_CORREGIDA = montos8("649.00", { baseGravada: "550.00", igv: "99.00" });
export const soloComponentes = (m: Montos8): Componentes => Object.fromEntries(COMPONENTES.map((c) => [c, m[c]])) as Componentes;

export const rutaCorregir = (clienteId: string, ventaId: string, periodo = PERIODO): string =>
  `${base(clienteId, periodo)}/${ventaId}/corregir`;
export const rutaVistaCorregir = (clienteId: string, ventaId: string, periodo = PERIODO): string =>
  `${rutaCorregir(clienteId, ventaId, periodo)}/vista`;
export const rutaCero = (clienteId: string, ventaId: string, periodo = PERIODO): string => `${base(clienteId, periodo)}/${ventaId}/cero`;
export const rutaOriginal = (clienteId: string, ventaId: string, periodo = PERIODO): string =>
  `${base(clienteId, periodo)}/${ventaId}/original`;
export const rutaVersiones = (clienteId: string, ventaId: string, periodo = PERIODO): string =>
  `${base(clienteId, periodo)}/${ventaId}/versiones`;

export interface FilaVersionBd extends Montos8 {
  venta_id: string;
  n: number;
  accion: string;
  usuario_id: string;
}

type Sql = BancoVentas["b"]["sql"];

/** Las filas de `venta_version` del cliente, por venta y `n`. */
export const versionesVentaBd = (sql: Sql, clienteId: string): Promise<FilaVersionBd[]> =>
  sql(
    `select venta_id, n::int as n, accion, usuario_id, base_gravada::text as "baseGravada", igv::text as igv,
            exonerada::text as exonerada, inafecta::text as inafecta, isc::text as isc, icbper::text as icbper,
            otros::text as otros, total::text as total, exportacion::text as exportacion,
            descuento_base::text as "descuentoBase", descuento_igv::text as "descuentoIgv", base_ivap::text as "baseIvap",
            ivap::text as ivap
       from venta_version where cliente_id = $1 order by venta_id, n`,
    [clienteId],
  ) as Promise<FilaVersionBd[]>;

export const auditoriaCorreccion = (sql: Sql, clienteId: string): Promise<any[]> =>
  sql(
    `select accion, usuario_id, entidad_id, datos from auditoria where cliente_id = $1 and accion = 'venta.corregida'
      order by ocurrida_en, id`,
    [clienteId],
  );

/** Las ventas dadas (del SIRE salvo que se pida `manual`), con nombre en las facturas y notas (formato oficial, 043 R-4). */
export async function sembrarConNombre(
  v: BancoVentas,
  tenantId: string,
  clienteId: string,
  filas: FilaV[],
  o: { usuarioId: string; periodo?: string; origen?: "sire" | "manual" },
): Promise<string[]> {
  const ids = await v.sembrarVentas(tenantId, clienteId, filas, o);
  await v.b.sql(
    "update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and tipo <> '03' and nombre_contraparte is null",
    [clienteId],
  );
  return ids;
}
