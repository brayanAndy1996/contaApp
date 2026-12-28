// Soporte de las pruebas de BD de la spec 059b (C3). No es una prueba (no termina en .spec.ts).
//
// CONTRATO de `packages/db` que fijan (lo implementa C4; todo exportado por `@contapp/db`, la `tx` de withTenant primero):
//   VentaFila suma `version: number` (la mayor `n`; 1 sin versiones) y `corregida: boolean` (algún monto vigente difiere del
//   original), obligatorios. Sus 13 montos (060a: 12 componentes y el total) son los VIGENTES, salvo en `original` de `leerFilasReemplazoVentas` (los de `venta`,
//   con `version: 1`, `corregida: false` y `exclusion: null`). `leerExistentes` sigue dando los de `venta`.
//   ventas/versiones.ts
//     corregirVenta(tx, { clienteId, periodo, ventaId, versionBase, usuarioId, montos }): Promise<void>
//     ponerVentaEnCero(tx, { clienteId, periodo, ventaId, versionBase, usuarioId }): Promise<void>
//     volverVentaAlOriginal(tx, { clienteId, periodo, ventaId, versionBase, usuarioId }): Promise<void>
//       Insertan la versión `versionBase + 1` (`montos`: los 13, como cadenas; los calcula el dominio). Lo que rechaza la BD sale
//       como VentasRepoError con su SQLSTATE: versión base vieja 23505 o 23514; excluida o USD (solo corregir) 23514.
//     leerVersionesVenta(tx, clienteId, periodo, ventaId): Promise<{ n, accion, montos, usuarioId, creadaEn: Date }[]>
//       `n` ascendente e INCLUYE la 1 (los montos de `venta`, accion «original», usuarioId = `creada_por`: nulo en una del
//       SIRE). Venta inexistente, o de otro estudio, cliente o periodo: [].
//   schema/ventas.ts: `ventaVersion`.
import { exportado } from "./auth-soporte";
import type { Tx } from "./soporte";
import type { MONTOS_CERO } from "./ventas-soporte";

export type Montos = Record<keyof typeof MONTOS_CERO, string>;

export interface VentaLeida extends Montos {
  id: string;
  clave: string;
  serie: string;
  numero: string;
  origen: string;
  moneda: string;
  version: number;
  corregida: boolean;
  exclusion: { motivo: string } | null;
}

export interface VersionVenta {
  n: number;
  accion: "corregir" | "cero" | "original";
  montos: Montos;
  usuarioId: string | null;
  creadaEn: Date;
}

export interface DatosVersionVenta {
  clienteId: string;
  periodo: string;
  ventaId: string;
  versionBase: number;
  usuarioId: string;
}

type F<A extends unknown[], R> = (tx: Tx, ...a: A) => Promise<R>;
const de =
  <A extends unknown[], R>(nombre: string): F<A, R> =>
  (tx, ...a) =>
    exportado<F<A, R>>(nombre)(tx, ...a);

export const corregirVenta = de<[DatosVersionVenta & { montos: Montos }], void>("corregirVenta");
export const ponerVentaEnCero = de<[DatosVersionVenta], void>("ponerVentaEnCero");
export const volverVentaAlOriginal = de<[DatosVersionVenta], void>("volverVentaAlOriginal");
export const leerVersionesVenta = de<[string, string, string], VersionVenta[]>("leerVersionesVenta");

export const listarVentas = de<[string, string, Record<string, unknown>], { filas: VentaLeida[]; total: number }>("listarVentas");
export const leerFilasVentas = de<[string, string], VentaLeida[]>("leerFilasVentas");
export const leerFilaVenta = de<[string, string, string], VentaLeida | null>("leerFilaVenta");
export const leerFilasReemplazoVentas = de<
  [string, string, (v: VentaLeida) => VentaLeida],
  { original: VentaLeida[]; vigente: VentaLeida[] }
>("leerFilasReemplazoVentas");
export const leerExistentes = de<[string, string], { clave: string; campos: Record<string, string> }[]>("leerExistentes");
export const leerTotalesVentasProrrata = de<
  [string, string[]],
  { periodo: string; pen: Record<string, string>; usd: Record<string, string | null>[] }[]
>("leerTotalesVentasProrrata");
export const quitarVentaManual = de<[string], boolean>("quitarVentaManual");
export const crearVentaManual = de<[Record<string, unknown>], VentaLeida>("crearVentaManual");
export const excluirVenta = de<[Record<string, unknown>], { id: string } | null>("excluirVenta");
export const restaurarVenta = de<[string, string], boolean>("restaurarVenta");
