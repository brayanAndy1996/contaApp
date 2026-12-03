// Soporte de las pruebas de la spec 044 (T2): el archivo real del SIRE (TXT de `fixtures/sire/http`, solo sintéticos de 041) y
// sus variantes por NOMBRE de columna. No es una prueba ni código de producción. Sin `@contapp/sunat` (el backend no lo importa).
import { readFileSync } from "node:fs";
import { comprimir } from "./soporte-importacion.js";

export const RUC_FIXTURE = "20700000002";
export const PERIODO_FIXTURE = "202610";

/** Un TXT sintético de `fixtures/sire/http`. */
export function fixtureSire(nombre: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../../../fixtures/sire/http/${nombre}`, import.meta.url)));
}
export const VENTAS_REAL = "ventas-propuesta-202610.txt";
export const COMPRAS_REAL = "compras-propuesta-202610.txt";

const aTexto = (b: Uint8Array): string => Buffer.from(b).toString("utf8");
const aBytes = (t: string): Uint8Array => new Uint8Array(Buffer.from(t, "utf8"));

/** El mismo archivo, de otro contribuyente (cambia el RUC propio en todas las filas; el BOM se conserva). */
export function paraRuc(bytes: Uint8Array, ruc: string): Uint8Array {
  return aBytes(aTexto(bytes).replaceAll(RUC_FIXTURE, ruc));
}

/** El mismo TXT dentro de un ZIP de una sola entrada. */
export function enZip(bytes: Uint8Array, nombre = "archivo.txt"): Uint8Array {
  return comprimir({ [nombre]: bytes });
}

interface Tabla {
  bom: boolean;
  lineas: string[][];
}
function leer(bytes: Uint8Array): Tabla {
  let t = aTexto(bytes);
  const bom = t.startsWith("﻿");
  if (bom) t = t.slice(1);
  const lineas = t.split("\n");
  if (lineas[lineas.length - 1] === "") lineas.pop();
  return { bom, lineas: lineas.map((l) => l.split("|")) };
}
function escribir(t: Tabla): Uint8Array {
  return aBytes((t.bom ? "﻿" : "") + t.lineas.map((c) => c.join("|")).join("\n") + "\n");
}
function indice(t: Tabla, columna: string): number {
  const i = (t.lineas[0] ?? []).indexOf(columna);
  if (i < 0) throw new Error(`la columna ${columna} no está en el fixture`);
  return i;
}

/** Cambia el valor de una celda por NOMBRE exacto de columna (`fila` desde 1 = primera fila de datos). */
export function conCelda(bytes: Uint8Array, fila: number, columna: string, valor: string): Uint8Array {
  const t = leer(bytes);
  const l = t.lineas[fila];
  if (l === undefined) throw new Error(`no hay fila ${fila}`);
  l[indice(t, columna)] = valor;
  return escribir(t);
}

/** Quita una columna (encabezado y filas). */
export function sinColumna(bytes: Uint8Array, columna: string): Uint8Array {
  const t = leer(bytes);
  const i = indice(t, columna);
  for (const l of t.lineas) l.splice(i, 1);
  return escribir(t);
}

/** Número de filas de datos de un TXT del SIRE. */
export const filasDeDatos = (bytes: Uint8Array): number => leer(bytes).lineas.length - 1;

/** Decimal sin ceros finales de la escala (`3.300` y `3.3` son el mismo tipo de cambio). */
export const sinCeros = (n: string | null | undefined): string | null =>
  n === null || n === undefined ? null : n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n;
