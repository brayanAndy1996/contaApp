// Soporte de las pruebas de la spec 044 (T2) en el worker: variantes por NOMBRE de columna de los TXT de `fixtures/sire/http` y un
// almacenamiento en memoria que registra lecturas y borrados. No es código de producción ni una prueba.
import { ArchivoNoEncontradoError } from "@contapp/storage";
import type { StorageProvider } from "@contapp/storage";

const aTexto = (b: Uint8Array): string => Buffer.from(b).toString("utf8");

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
  return new Uint8Array(Buffer.from((t.bom ? "﻿" : "") + t.lineas.map((c) => c.join("|")).join("\n") + "\n", "utf8"));
}
const indice = (t: Tabla, columna: string): number => {
  const i = (t.lineas[0] ?? []).indexOf(columna);
  if (i < 0) throw new Error(`la columna ${columna} no está en el fixture`);
  return i;
};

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

/** El mismo texto en latin1 (no UTF-8). */
export const enLatin1 = (bytes: Uint8Array): Uint8Array =>
  new Uint8Array(Buffer.from(aTexto(bytes).replace("﻿", ""), "latin1"));

export const filasDeDatos = (bytes: Uint8Array): number => leer(bytes).lineas.length - 1;

/** `StorageProvider` en memoria (sin validar rutas) que anota cada lectura y cada borrado. */
export class AlmacenFalso implements StorageProvider {
  readonly objetos = new Map<string, Uint8Array>();
  readonly lecturas: string[] = [];
  readonly borrados: string[] = [];
  guardar(ruta: string, bytes: Uint8Array): Promise<void> {
    this.objetos.set(ruta, Uint8Array.from(bytes));
    return Promise.resolve();
  }
  leer(ruta: string): Promise<Uint8Array> {
    this.lecturas.push(ruta);
    const b = this.objetos.get(ruta);
    return b === undefined ? Promise.reject(new ArchivoNoEncontradoError()) : Promise.resolve(Uint8Array.from(b));
  }
  eliminar(ruta: string): Promise<void> {
    this.borrados.push(ruta);
    this.objetos.delete(ruta);
    return Promise.resolve();
  }
}
