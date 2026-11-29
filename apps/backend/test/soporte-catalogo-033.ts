/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Soporte de las pruebas HTTP de la spec 033 (T5, rojo): catálogo global de proveedores (D-3, D-4, D-7, D-8). Rutas, RUC sintéticos únicos por
// ejecución (prefijo `2033`, nunca los `207…` de los fixtures: el catálogo es global y otras pruebas corren en la misma BD), XML sintéticos
// derivados del fixture F001-3064 y limpieza por SQL con la conexión de migraciones (superusuario) de las tablas de solo inserción. No es una
// prueba ni código de producción. Datos sintéticos.
//
// CONTRATO HTTP QUE ASUMEN LAS PRUEBAS (plan 033, «API»; T12 lo implementa). Prefijo `plataforma/catalogo`, todas `@SinEstudio` +
// `@SoloPlataforma`, `Cache-Control: no-store`, errores como `{codigo}`:
//  - `GET ?busqueda=` -> 200 `{proveedores: ProveedorGlobalDto[]}` (todos, también inactivos, por RUC; `busqueda` filtra por RUC o razón social).
//  - `POST {ruc, razonSocial?, emisorIsc, emisorIcbper, nota?}` -> 201 con el `ProveedorGlobalDto` (activa true, versión 1); repetido 409 `ruc_existente`.
//  - `PUT :ruc {razonSocial, emisorIsc, emisorIcbper, nota, activa, version}` -> 200 con el DTO (versión + 1); versión distinta 409
//    `version_cambiada`; RUC inexistente 404 `no_encontrado`.
//  - `GET :ruc/historial?limite=` -> 200 `{items: HistorialCatalogoDto[]}` (más recientes primero; `limite` 1..200); RUC inexistente 404.
//  - `GET senales` -> 200 `{senales: SenalCatalogoDto[]}` (solo celdas con n >= 3; orden por RUC y señal).
//  - 400 `entrada_invalida` ante cuerpo o consulta fuera de los esquemas estrictos de `@contapp/shared`; 403 `permiso_denegado` con sesión
//    de estudio (con o sin `X-Estudio`) o sin alta en `admin_plataforma`; 401 sin sesión.
import { randomInt } from "node:crypto";
import { createDb } from "@contapp/db";
import { cambiar, xmlDe } from "./soporte-xml.js";

export const RUTA_CATALOGO = "/plataforma/catalogo";
export const RUTA_SENALES = `${RUTA_CATALOGO}/senales`;
export const rutaCatalogoRuc = (ruc: string): string => `${RUTA_CATALOGO}/${ruc}`;
export const rutaCatalogoHistorial = (ruc: string, consulta = ""): string => `${RUTA_CATALOGO}/${ruc}/historial${consulta}`;

export const ENTRADA_INVALIDA = { codigo: "entrada_invalida" };
export const PERMISO_DENEGADO = { codigo: "permiso_denegado" };
export const NO_ENCONTRADO = { codigo: "no_encontrado" };
export const VERSION_CAMBIADA = { codigo: "version_cambiada" };
export const RUC_EXISTENTE = { codigo: "ruc_existente" };

export const CLAVES_PROVEEDOR = ["activa", "emisorIcbper", "emisorIsc", "nota", "razonSocial", "ruc", "version"];
export const CLAVES_HISTORIAL = ["accion", "antes", "despues", "ocurridaEn", "ruc", "usuarioId"];
export const CLAVES_SENAL = ["n", "ruc", "senal"];

/** Canarios que no deben aparecer en ningún log ni respuesta ajena (D-8). */
export const CANARIO_RAZON = "CANARIO-RAZON-033 SAC";
export const CANARIO_NOTA = "CANARIO-NOTA-033";

/** Montos únicos del XML de ISC sintético (para buscarlos en los logs). */
export const ISC_XML = "23.47";
export const TOTAL_XML_ISC = "141.47";
export const RUC_XML_3064 = "20700000053";

/** XML de ICBPER: F001-3064 (IGV 18.00 sobre 100.00 + ICBPER 1.50 por 3 bolsas), con el proveedor y el receptor pedidos. */
export function xmlIcbper(rucCliente: string, rucProveedor: string): string {
  return cambiar(xmlDe("3064", rucCliente), RUC_XML_3064, rucProveedor);
}

/**
 * XML de ISC sintético (variante de F001-3064): el segundo tributo pasa de ICBPER (7152) a ISC (2000) por `ISC_XML` y los totales
 * se ajustan. Compra del fixture: BI DG 100.00 + IGV 18.00 = 118.00, fecha 2026-10-08, F001-3064.
 */
export function xmlIsc(rucCliente: string, rucProveedor: string): string {
  let x = xmlIcbper(rucCliente, rucProveedor);
  x = cambiar(x, "7152", "2000");
  x = cambiar(x, "ICBPER", "ISC");
  x = cambiar(x, "OTH", "EXC");
  x = cambiar(x, "1.50", ISC_XML);
  return cambiar(x, "19.50", "41.47");
}

export interface LimpiezaCatalogo {
  /** RUC 20 nuevo y único, registrado para borrar su fila e historial al cerrar. */
  ruc(): string;
  /** Registra un estudio cuyas filas de `correccion_confirmacion` se borran al cerrar (solo inserción: se borra con `replica`). */
  tenant(tenantId: string): void;
  /** SQL con la conexión de migraciones (superusuario: no pasa por RLS ni por grants). */
  sql<T = any>(texto: string, valores?: unknown[]): Promise<T[]>;
  /** Filas de una tabla que aún no existe (rojo antes de 0090) cuentan como vacías; cualquier otro error se propaga. */
  sqlONada<T = any>(texto: string, valores?: unknown[]): Promise<T[]>;
  limpiar(): Promise<void>;
  cerrar(): Promise<void>;
}

export function abrirLimpieza(): LimpiezaCatalogo {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url) throw new Error("falta MIGRATIONS_DATABASE_URL para las pruebas del catálogo");
  const db = createDb({ rolApp: "contapp_backend", url, poolMax: 2 });
  const rucs = new Set<string>();
  const tenants = new Set<string>();
  const sql: LimpiezaCatalogo["sql"] = async (texto, valores) => (await db.pool.query(texto, valores)).rows;
  return {
    ruc: () => {
      const base = `2033${String(randomInt(0, 1_000_000)).padStart(6, "0")}`;
      const suma = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((a, w, i) => a + w * Number(base[i]), 0);
      const r = `${base}${(11 - (suma % 11)) % 10}`;
      rucs.add(r);
      return r;
    },
    tenant: (t) => {
      tenants.add(t);
    },
    sql,
    sqlONada: async (texto, valores) => {
      try {
        return await sql(texto, valores);
      } catch (e) {
        if ((e as { code?: string }).code === "42P01") return [];
        throw e;
      }
    },
    limpiar: async () => {
      const c = await db.pool.connect();
      try {
        await c.query("SET session_replication_role = replica");
        const q = (texto: string, valores: unknown[]) => c.query(texto, valores).catch(() => undefined);
        await q("delete from correccion_confirmacion where tenant_id = any($1::uuid[])", [[...tenants]]);
        await q("delete from proveedor_global_historial where ruc = any($1::text[])", [[...rucs]]);
        await q("delete from proveedor_global where ruc = any($1::text[])", [[...rucs]]);
      } finally {
        c.release(true); // se destruye: no vuelve al pool con session_replication_role = replica
      }
    },
    cerrar: () => db.close(),
  };
}
