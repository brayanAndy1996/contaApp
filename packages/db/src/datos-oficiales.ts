// Datos del formato oficial de importación RCE/RVIE (spec 043, plan «Contratos»). `packages/db` no depende de `packages/domain`: estos
// tipos son estructuralmente los `DatosOficiales` y `DocumentoModificado` del dominio, y viajan SIEMPRE como texto (fechas
// AAAA-MM-DD, el año de la DAM como cadena de 4 dígitos): nunca `number`. Un dato ausente es la propiedad ausente; `datosOficiales`
// nunca es `{}` (si no hay ningún dato, la propiedad no existe: la fila es la de antes, CA-12).
//
// En la BD son columnas planas, todas NULL por defecto: `compra_version` (car, fecha_vencimiento, dam_anio, mod_*) y `venta`
// (fecha_vencimiento, mod_*, nombre_contraparte), ambas de la migración 0100. Un texto vacío se guarda como NULL.
import type { Fila } from "./compras/errores";

/** Documento que modifica una NC o ND. `dam` (código de aduana) solo en compras. */
export interface DocumentoModificadoDb {
  fecha: string;
  tipo: string;
  serie: string;
  numero: string;
  dam?: string;
}

/** Datos para SUNAT de una compra (`car`, `damAnio`, `modificado.dam`) o de una venta (`nombreContraparte`). */
export interface DatosOficialesDb {
  car?: string;
  /** AAAA-MM-DD. */
  fechaVencimiento?: string;
  /** Año de la DAM o DSI como texto. */
  damAnio?: string;
  modificado?: DocumentoModificadoDb;
  nombreContraparte?: string;
}

/** Texto vacío o ausente = sin dato (NULL). */
const aNulo = (v: string | undefined | null): string | null => (v === undefined || v === null || v === "" ? null : v);

/**
 * R-8 (H-043-R2-3, H-043-R2-4): los datos de un comprobante que aparece varias veces en la misma propuesta. Cada dato toma el primer valor
 * no vacío entre las apariciones; si dos apariciones traen valores no vacíos distintos, ese dato queda fuera (no se completa: lo pide la
 * prevalidación). El documento modificado se compara como un bloque entero (nunca mezcla dos documentos). Sin datos, `undefined`.
 */
export function fusionarDatosOficiales(apariciones: readonly (DatosOficialesDb | undefined)[]): DatosOficialesDb | undefined {
  const r: DatosOficialesDb = {};
  for (const k of ["car", "fechaVencimiento", "damAnio", "nombreContraparte"] as const) {
    const valores = new Set(apariciones.map((d) => aNulo(d?.[k])).filter((v): v is string => v !== null));
    const [unico] = valores;
    if (valores.size === 1 && unico !== undefined) r[k] = unico;
  }
  const bloques = new Map<string, DocumentoModificadoDb>();
  for (const d of apariciones) {
    const m = d?.modificado;
    if (m === undefined) continue;
    const partes = [m.fecha, m.tipo, m.serie, m.numero, m.dam].map(aNulo);
    if (partes.every((p) => p === null)) continue;
    const clave = JSON.stringify(partes);
    if (!bloques.has(clave)) bloques.set(clave, m);
  }
  const [bloque] = bloques.values();
  if (bloques.size === 1 && bloque !== undefined) r.modificado = { ...bloque };
  return Object.keys(r).length === 0 ? undefined : r;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Compras: `compra_version`

/** Las 8 columnas de `compra_version` como las lleva el jsonb de inserción (claves de columna, texto o null). */
export type ColumnasDatosCompra = Record<
  "car" | "fecha_vencimiento" | "dam_anio" | "mod_fecha" | "mod_tipo" | "mod_serie" | "mod_numero" | "mod_dam",
  string | null
>;

export function columnasDeCompra(d: DatosOficialesDb | undefined): ColumnasDatosCompra {
  return {
    car: aNulo(d?.car),
    fecha_vencimiento: aNulo(d?.fechaVencimiento),
    dam_anio: aNulo(d?.damAnio),
    mod_fecha: aNulo(d?.modificado?.fecha),
    mod_tipo: aNulo(d?.modificado?.tipo),
    mod_serie: aNulo(d?.modificado?.serie),
    mod_numero: aNulo(d?.modificado?.numero),
    mod_dam: aNulo(d?.modificado?.dam),
  };
}

/** Lectura de las 8 columnas de una compra (alias `v` de `compra_version`), en texto. Se agrega a las columnas de `CompraLeida`. */
export const COLUMNAS_DATOS_COMPRA = `v.car as car, to_char(v.fecha_vencimiento, 'YYYY-MM-DD') as fecha_vencimiento,
  v.dam_anio::text as dam_anio, to_char(v.mod_fecha, 'YYYY-MM-DD') as mod_fecha, rtrim(v.mod_tipo) as mod_tipo,
  v.mod_serie as mod_serie, v.mod_numero as mod_numero, rtrim(v.mod_dam) as mod_dam`;

/** Lo mismo sin alias, para un `RETURNING` o una lectura de `compra_version` sola. */
export const COLUMNAS_DATOS_COMPRA_SIN_ALIAS = `car, to_char(fecha_vencimiento, 'YYYY-MM-DD') as fecha_vencimiento,
  dam_anio::text as dam_anio, to_char(mod_fecha, 'YYYY-MM-DD') as mod_fecha, rtrim(mod_tipo) as mod_tipo,
  mod_serie, mod_numero, rtrim(mod_dam) as mod_dam`;

/** `{ datosOficiales }` si la fila trae alguno de los 8 datos; `{}` si todos son NULL (la fila no gana la propiedad). */
export function datosDeFilaCompra(f: Fila): { datosOficiales?: DatosOficialesDb } {
  const hayModificado =
    f.mod_fecha != null || f.mod_tipo != null || f.mod_serie != null || f.mod_numero != null || f.mod_dam != null;
  const d: DatosOficialesDb = {
    ...(f.car == null ? {} : { car: f.car as string }),
    ...(f.fecha_vencimiento == null ? {} : { fechaVencimiento: f.fecha_vencimiento as string }),
    ...(f.dam_anio == null ? {} : { damAnio: f.dam_anio as string }),
    ...(hayModificado
      ? {
          modificado: {
            fecha: (f.mod_fecha ?? "") as string,
            tipo: (f.mod_tipo ?? "") as string,
            serie: (f.mod_serie ?? "") as string,
            numero: (f.mod_numero ?? "") as string,
            ...(f.mod_dam == null ? {} : { dam: f.mod_dam as string }),
          },
        }
      : {}),
  };
  return Object.keys(d).length === 0 ? {} : { datosOficiales: d };
}

/** Igualdad por valor de los datos de dos versiones (ausente, `{}` y todo vacío son lo mismo). */
export function mismosDatosOficialesCompra(a: DatosOficialesDb | undefined, b: DatosOficialesDb | undefined): boolean {
  const x = columnasDeCompra(a);
  const y = columnasDeCompra(b);
  return (Object.keys(x) as (keyof ColumnasDatosCompra)[]).every((k) => x[k] === y[k]);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Ventas: `venta`

/** Las 6 columnas de `venta` como las lleva el jsonb de inserción. */
export type ColumnasDatosVenta = Record<
  "fecha_vencimiento" | "mod_fecha" | "mod_tipo" | "mod_serie" | "mod_numero" | "nombre_contraparte",
  string | null
>;

export function columnasDeVenta(d: DatosOficialesDb | undefined): ColumnasDatosVenta {
  return {
    fecha_vencimiento: aNulo(d?.fechaVencimiento),
    mod_fecha: aNulo(d?.modificado?.fecha),
    mod_tipo: aNulo(d?.modificado?.tipo),
    mod_serie: aNulo(d?.modificado?.serie),
    mod_numero: aNulo(d?.modificado?.numero),
    nombre_contraparte: aNulo(d?.nombreContraparte),
  };
}

/** Las 6 columnas de `venta` en texto (la fecha en AAAA-MM-DD), para agregar a `COLUMNAS_VENTA`. */
export const COLUMNAS_DATOS_VENTA = `to_char(fecha_vencimiento, 'YYYY-MM-DD') as fecha_vencimiento,
  to_char(mod_fecha, 'YYYY-MM-DD') as mod_fecha, rtrim(mod_tipo) as mod_tipo, mod_serie, mod_numero, nombre_contraparte`;

/** `{ datosOficiales }` si la venta trae alguno de los 6 datos; `{}` si todos son NULL. Nunca `car`, `damAnio` ni `modificado.dam`. */
export function datosDeFilaVenta(f: Fila): { datosOficiales?: DatosOficialesDb } {
  const hayModificado = f.mod_fecha != null || f.mod_tipo != null || f.mod_serie != null || f.mod_numero != null;
  const d: DatosOficialesDb = {
    ...(f.fecha_vencimiento == null ? {} : { fechaVencimiento: f.fecha_vencimiento as string }),
    ...(hayModificado
      ? {
          modificado: {
            fecha: (f.mod_fecha ?? "") as string,
            tipo: (f.mod_tipo ?? "") as string,
            serie: (f.mod_serie ?? "") as string,
            numero: (f.mod_numero ?? "") as string,
          },
        }
      : {}),
    ...(f.nombre_contraparte == null ? {} : { nombreContraparte: f.nombre_contraparte as string }),
  };
  return Object.keys(d).length === 0 ? {} : { datosOficiales: d };
}
