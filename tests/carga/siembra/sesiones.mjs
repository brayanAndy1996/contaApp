// Spec 048 (CA-4) · Prepara las sesiones que reutiliza k6. El login está limitado a 20 por IP cada 10 min (`login_ip`,
// migración 0075): si cada VU iniciara sesión, una carga de 50 VUs daría 429. Aquí se inicia sesión una vez por contador
// sembrado (y se reutiliza la sesión guardada si sigue viva), y se cargan credenciales de fixture en los clientes de la
// cola para que la descarga mock pueda correr. Escribe `datos/sesiones.json` (permisos 600, ignorado por git).
//
// Uso: BASE_URL=http://servidor:4000 APP_ORIGIN=https://app.servidor node siembra/sesiones.mjs
import { SEED } from "@contapp/db";
import { ARCHIVO_DATOS, ARCHIVO_SESIONES, escribirJson, leerJson, salir } from "./comun.mjs";
import { existsSync, readFileSync } from "node:fs";

const NOMBRE_COOKIE = "__Host-contapp_sid";
/** Valores de fixture, como `CREDENCIALES_FIXTURE` de la E2E. El mock no los valida contra nada real. */
const CREDENCIALES = {
  sol: { usuario: "USUPRUEBA", clave: "CLAVEPRUEBA" },
  sire_api: { clientId: "CIDPRUEBA", clientSecret: "CSECPRUEBA" },
};

const BASE_URL = (process.env.BASE_URL ?? process.env.BACKEND_URL ?? "").replace(/\/+$/, "");
const APP_ORIGIN = process.env.APP_ORIGIN ?? "";
if (BASE_URL === "") salir("Falta BASE_URL (URL del backend del servidor de prueba).");
if (APP_ORIGIN === "") salir("Falta APP_ORIGIN (origen del frontend que acepta el backend; cabecera Origin).");

const datos = leerJson(ARCHIVO_DATOS, "Corre antes: pnpm siembra -- --confirmo-entorno-de-prueba");
const previas = existsSync(ARCHIVO_SESIONES) ? JSON.parse(readFileSync(ARCHIVO_SESIONES, "utf8")) : { sesiones: [] };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function cabeceras(cookie, tenantId, csrf) {
  return {
    "Content-Type": "application/json",
    Origin: APP_ORIGIN,
    ...(cookie === undefined ? {} : { Cookie: cookie }),
    ...(tenantId === undefined ? {} : { "X-Estudio": tenantId }),
    ...(csrf === undefined ? {} : { "X-CSRF-Token": csrf }),
  };
}

function cookieDe(r) {
  const linea = r.headers.getSetCookie().find((c) => c.startsWith(`${NOMBRE_COOKIE}=`));
  if (linea === undefined) throw new Error("La respuesta no trae la cookie de sesión.");
  return linea.split(";")[0];
}

/** El CSRF de la sesión, o `null` si la sesión ya no sirve. */
async function csrfDe(cookie) {
  const r = await fetch(`${BASE_URL}/auth/sesion`, { headers: cabeceras(cookie) });
  if (r.status !== 200) return null;
  const cuerpo = await r.json();
  return typeof cuerpo.csrf === "string" ? cuerpo.csrf : null;
}

async function login(correo, tenantId) {
  for (let intento = 0; ; intento += 1) {
    const r = await fetch(`${BASE_URL}/auth/login`, {
      method: "POST",
      headers: cabeceras(),
      body: JSON.stringify({ correo, contrasena: SEED.contrasenaDesarrollo }),
    });
    if (r.status === 429 && intento < 12) {
      console.log("carga: login limitado (20 por IP cada 10 min); espero 60 s…");
      await dormir(60_000);
      continue;
    }
    if (r.status !== 200) throw new Error(`POST /auth/login respondió ${r.status} para ${correo}.`);
    let cookie = cookieDe(r);
    const cuerpo = await r.json();
    if (cuerpo.estudioActivo?.id !== tenantId) {
      const csrf = await csrfDe(cookie);
      const c = await fetch(`${BASE_URL}/auth/estudio`, {
        method: "POST",
        headers: cabeceras(cookie, undefined, csrf ?? ""),
        body: JSON.stringify({ tenantId }),
      });
      if (c.status !== 200) throw new Error(`POST /auth/estudio respondió ${c.status}.`);
      cookie = cookieDe(c);
    }
    return cookie;
  }
}

async function credenciales(sesion, clienteId) {
  const r = await fetch(`${BASE_URL}/clientes/${clienteId}/credenciales`, {
    headers: cabeceras(sesion.cookie, sesion.tenantId),
  });
  if (r.status !== 200) throw new Error(`GET credenciales respondió ${r.status}.`);
  const lista = await r.json();
  for (const tipo of ["sol", "sire_api"]) {
    const estado = lista.find((c) => c.tipo === tipo)?.estado ?? "no_configurada";
    if (estado !== "no_configurada") continue;
    const p = await fetch(`${BASE_URL}/clientes/${clienteId}/credenciales/${tipo}`, {
      method: "PUT",
      headers: cabeceras(sesion.cookie, sesion.tenantId, sesion.csrf),
      body: JSON.stringify(CREDENCIALES[tipo]),
    });
    if (p.status < 200 || p.status > 299) throw new Error(`PUT credenciales/${tipo} respondió ${p.status}.`);
  }
}

const sesiones = [];
let nuevas = 0;
for (const e of datos.estudios) {
  for (const correo of e.usuarios) {
    const previa = previas.sesiones.find((s) => s.correo === correo && s.tenantId === e.tenantId);
    let cookie = previa?.cookie;
    let csrf = cookie === undefined ? null : await csrfDe(cookie);
    if (csrf === null) {
      cookie = await login(correo, e.tenantId);
      csrf = await csrfDe(cookie);
      nuevas += 1;
      if (csrf === null) throw new Error(`La sesión nueva de ${correo} no responde en /auth/sesion.`);
    }
    sesiones.push({ correo, tenantId: e.tenantId, cookie, csrf });
  }
  const primera = sesiones.find((s) => s.tenantId === e.tenantId);
  for (const c of e.cola) await credenciales(primera, c.clienteId);
}
escribirJson(ARCHIVO_SESIONES, { baseUrl: BASE_URL, creado: new Date().toISOString(), sesiones });
console.log(`carga: ${sesiones.length} sesiones listas (${nuevas} nuevas) en ${ARCHIVO_SESIONES}.`);
