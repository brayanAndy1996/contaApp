// Spec 048 · Piezas comunes de la siembra de carga: guarda de entorno, rutas, conexión y formato del archivo de datos.
// La siembra escribe por SQL con la conexión de migraciones (superusuario), como la de la E2E (tests/e2e/soporte/siembra.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const RAIZ_CARGA = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DIR_DATOS = join(RAIZ_CARGA, "datos");
/** Estudios, clientes y correos sembrados. Sin contraseñas ni cookies. */
export const ARCHIVO_DATOS = join(DIR_DATOS, "carga.json");
/** Cookies y CSRF de las sesiones que usa k6. Secreto: ignorado por git y nunca copiado a `resultados/`. */
export const ARCHIVO_SESIONES = join(DIR_DATOS, "sesiones.json");

/** Prefijo de los estudios y correos de la carga: lo que `borrar` busca y lo único que toca. */
export const PREFIJO_ESTUDIO = "CARGA-K6 ";
export const DOMINIO_CORREO = "carga-k6.contapp.test";

const BANDERA = "--confirmo-entorno-de-prueba";

/** CA-8: nunca en producción y nunca sin la confirmación explícita de quien la corre. */
export function exigirEntornoDePrueba(argv = process.argv) {
  if (process.env.NODE_ENV === "production") {
    salir("NODE_ENV=production: la siembra de carga no corre en producción.");
  }
  if (!argv.includes(BANDERA)) {
    salir(`Falta ${BANDERA}: confirma que la BD es de un servidor de prueba (escribe y borra datos).`);
  }
}

export function salir(mensaje) {
  console.error(`carga: ${mensaje}`);
  process.exit(1);
}

/** Valor de `--nombre=valor` o el de la variable de entorno, o el defecto. */
export function opcion(nombre, variable, defecto, argv = process.argv) {
  const pref = `--${nombre}=`;
  const a = argv.find((x) => x.startsWith(pref));
  if (a !== undefined) return a.slice(pref.length);
  return process.env[variable] ?? defecto;
}

export function entero(texto, nombre, min, max) {
  const n = Number(texto);
  if (!Number.isInteger(n) || n < min || n > max) salir(`${nombre} debe ser un entero de ${min} a ${max}.`);
  return n;
}

/** Pool sobre MIGRATIONS_DATABASE_URL. El mensaje de error nunca incluye la URL (lleva la contraseña). */
export function poolMigraciones() {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined || url === "") salir("Falta MIGRATIONS_DATABASE_URL (superusuario de la BD del servidor de prueba).");
  return new pg.Pool({ connectionString: url, max: 4 });
}

export async function enTransaccion(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (error) {
    await c.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    c.release();
  }
}

export function leerJson(ruta, queFalta) {
  if (!existsSync(ruta)) salir(`No existe ${ruta}. ${queFalta}`);
  return JSON.parse(readFileSync(ruta, "utf8"));
}

/** Escribe con permisos 600: el archivo de sesiones lleva cookies. */
export function escribirJson(ruta, datos) {
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, `${JSON.stringify(datos, null, 2)}\n`, { mode: 0o600 });
}

/**
 * RUC sintético con dígito verificador válido (módulo 11 de SUNAT) que termina en 0-6: el mock del SIRE trata 7, 8 y 9
 * como centinelas de error (packages/sunat/src/mock/sire-api-client.mock.ts).
 */
export function rucSintetico(semilla) {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  for (let k = semilla; ; k += 1) {
    const base = `207${String(k).padStart(7, "0")}`;
    const suma = [...base].reduce((s, d, i) => s + Number(d) * (pesos[i] ?? 0), 0);
    const r = 11 - (suma % 11);
    const dv = r === 10 ? 0 : r === 11 ? 1 : r;
    if (dv <= 6) return { ruc: `${base}${dv}`, siguiente: k + 1 };
  }
}
