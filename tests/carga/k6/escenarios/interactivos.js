// Spec 048 · Escenarios de una persona usando la app: `navegacion` (entrar y moverse) y `grilla` (abrir el periodo
// de 5.000 compras y ventas, editar una celda y abrir la lupa).
import { sleep } from "k6";
import { Trend } from "k6/metrics";
import { DATOS, PERFIL } from "../lib/config.js";
import { escribir, json, obtener, sesionDelVu } from "../lib/http.js";

const cargaCompras = new Trend("grilla_carga_compras", true);
const cargaVentas = new Trend("grilla_carga_ventas", true);

/** Pausa de lectura de una persona (en humo, mínima para validar rápido). */
function pensar(min, max) {
  sleep(PERFIL === "humo" ? 0.2 : min + Math.random() * (max - min));
}

function grillaDe(sesion) {
  const e = DATOS.estudios.find((x) => x.tenantId === sesion.tenantId);
  return `/clientes/${e.grilla.clienteId}/periodos/${e.grilla.periodo}`;
}

export function navegacion() {
  const s = sesionDelVu();
  obtener(s, "/auth/sesion", "auth/sesion");
  obtener(s, "/acceso/yo", "acceso/yo");
  obtener(s, "/notificaciones/no-leidas", "notificaciones/no-leidas");
  pensar(1, 3);
  obtener(s, "/clientes", "clientes");
  pensar(1, 3);
  obtener(s, "/notificaciones", "notificaciones");
  obtener(s, "/trabajos/resumen", "trabajos/resumen");
  pensar(2, 5);
  const base = grillaDe(s);
  obtener(s, `${base}/compras/resumen`, "compras/resumen");
  obtener(s, `${base}/ventas/resumen`, "ventas/resumen");
  pensar(2, 5);
}

/** Como `cargarPeriodo` del frontend: bloques de 1.000 por cursor hasta `siguiente = null`. */
function cargarCompras(s, base) {
  const inicio = Date.now();
  const filas = [];
  let cursor = null;
  for (let bloque = 0; bloque < 25; bloque += 1) {
    const q = cursor === null ? "?limite=1000" : `?limite=1000&cursor=${encodeURIComponent(cursor)}`;
    const cuerpo = json(obtener(s, `${base}/compras${q}`, "compras/bloque", "grilla"));
    if (cuerpo === null) return filas;
    for (const f of cuerpo.filas) filas.push({ id: f.id, version: f.version });
    cursor = cuerpo.siguiente;
    if (cursor === null) break;
  }
  cargaCompras.add(Date.now() - inicio);
  return filas;
}

/** BI entre 100.00 y 199.99 e IGV al 18 %, en céntimos enteros (sin coma flotante en los montos). */
function montosAlAzar() {
  const bi = 10_000 + Math.floor(Math.random() * 10_000);
  const igv = Math.round((bi * 18) / 100);
  const texto = (c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
  return { biDg: texto(bi), igvDg: texto(igv) };
}

export function grilla() {
  const s = sesionDelVu();
  const base = grillaDe(s);

  const filas = cargarCompras(s, base);
  obtener(s, `${base}/compras/resumen`, "compras/resumen");
  pensar(2, 4);
  if (filas.length > 0) {
    const f = filas[Math.floor(Math.random() * filas.length)];
    obtener(s, `${base}/compras/${f.id}/detalle`, "compras/detalle", "lupa");
    pensar(1, 3);
    // Editar una celda: con otra persona sobre la misma fila el servidor responde 409 (esperado, no es error).
    escribir(s, "POST", `${base}/compras/${f.id}/editar`, { versionBase: f.version, cambios: montosAlAzar() }, "compras/editar");
    obtener(s, `${base}/compras/resumen`, "compras/resumen");
  }
  pensar(2, 4);

  const inicio = Date.now();
  const ventas = json(obtener(s, `${base}/ventas?tamano=todas`, "ventas/todas", "grilla"));
  if (ventas !== null) cargaVentas.add(Date.now() - inicio);
  obtener(s, `${base}/ventas/resumen`, "ventas/resumen");
  if (ventas !== null && ventas.filas.length > 0) {
    const v = ventas.filas[Math.floor(Math.random() * ventas.filas.length)];
    pensar(1, 3);
    obtener(s, `${base}/ventas/${v.id}/detalle`, "ventas/detalle", "lupa");
  }
  pensar(2, 4);
}
