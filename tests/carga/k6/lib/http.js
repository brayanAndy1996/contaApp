// Spec 048 · Peticiones al API con la sesión del VU. Cada petición lleva `nombre` (agrupa URLs con ids) y `limite`
// (qué umbral le aplica: api, grilla, lupa, generar, cola). Nunca se imprime la cookie ni el CSRF.
import http from "k6/http";
import exec from "k6/execution";
import { Counter } from "k6/metrics";
import { APP_ORIGIN, BASE_URL, SESIONES } from "./config.js";

export const respuestas429 = new Counter("respuestas_429");
const errores = new Counter("respuestas_error");

/** Respuestas esperadas además de 2xx: 409 es un conflicto de concurrencia legítimo (dos VUs sobre la misma fila). */
const CON_CONFLICTO = http.expectedStatuses({ min: 200, max: 299 }, 409);

/** La sesión del VU: reparto circular de las sesiones preparadas (varios VUs comparten una persona). */
export function sesionDelVu(desplazamiento = 0) {
  return SESIONES[(exec.vu.idInTest - 1 + desplazamiento) % SESIONES.length];
}

/** Sesión de un estudio concreto (generar y cola trabajan por estudio). */
export function sesionDelEstudio(tenantId) {
  const s = SESIONES.find((x) => x.tenantId === tenantId);
  if (s === undefined) throw new Error("No hay sesión para un estudio sembrado: corre `pnpm sesiones`.");
  return s;
}

function cabeceras(sesion, escritura) {
  const h = { Cookie: sesion.cookie, "X-Estudio": sesion.tenantId };
  if (escritura) {
    h.Origin = APP_ORIGIN;
    h["X-CSRF-Token"] = sesion.csrf;
    h["Content-Type"] = "application/json";
  }
  return h;
}

function registrar(r, metodo, nombre) {
  if (r.status === 429) respuestas429.add(1, { nombre });
  if (r.status === 0 || r.status >= 500 || (r.status >= 400 && r.status !== 409)) {
    errores.add(1, { nombre, status: String(r.status) });
    // Solo método, nombre lógico y estado: ni URL con ids ni cuerpo (podría traer datos del estudio).
    console.warn(`${metodo} ${nombre} respondió ${r.status}`);
  }
  return r;
}

/** GET con la sesión. `limite` elige el umbral; `nombre`, la fila del resumen. */
export function obtener(sesion, ruta, nombre, limite = "api") {
  const r = http.get(`${BASE_URL}${ruta}`, {
    headers: cabeceras(sesion, false),
    tags: { nombre, limite },
  });
  return registrar(r, "GET", nombre);
}

/** POST/PUT con la sesión, `Origin` y CSRF. Acepta 409 como respuesta esperada. */
export function escribir(sesion, metodo, ruta, cuerpo, nombre, limite = "api") {
  const r = http.request(metodo, `${BASE_URL}${ruta}`, cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    headers: cabeceras(sesion, true),
    tags: { nombre, limite },
    responseCallback: CON_CONFLICTO,
  });
  return registrar(r, metodo, nombre);
}

/** JSON de la respuesta, o `null` si no es 2xx o no es JSON. */
export function json(r) {
  if (r.status < 200 || r.status > 299) return null;
  try {
    return r.json();
  } catch (_) {
    return null;
  }
}
