// Spec 048 · Configuración de la corrida: variables de entorno, datos sembrados, sesiones y perfiles de carga.
// Todo se lee en el contexto de inicio de k6 (open() solo funciona ahí).

const ESCENARIOS_VALIDOS = ["navegacion", "grilla", "generar", "cola"];
const PERFILES_VALIDOS = ["humo", "carga", "estres", "pico"];

function exigir(nombre) {
  const v = __ENV[nombre];
  if (v === undefined || v === "") {
    throw new Error(`Falta la variable ${nombre}. Ver tests/carga/README.md.`);
  }
  return v;
}

function entero(nombre, defecto) {
  const v = __ENV[nombre];
  if (v === undefined || v === "") return defecto;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${nombre} debe ser un entero positivo.`);
  return n;
}

export const BASE_URL = exigir("BASE_URL").replace(/\/+$/, "");
/** CA-6: las escrituras llevan `Origin`; sin él el backend responde 403 `origen_invalido`. */
export const APP_ORIGIN = exigir("APP_ORIGIN");
export const ETIQUETA_SERVIDOR = __ENV.ETIQUETA_SERVIDOR || "sin-etiqueta";
export const PERFIL = __ENV.PERFIL || "humo";
if (!PERFILES_VALIDOS.includes(PERFIL)) {
  throw new Error(`PERFIL debe ser uno de: ${PERFILES_VALIDOS.join(", ")}.`);
}
export const ESCENARIOS = (__ENV.ESCENARIOS || ESCENARIOS_VALIDOS.join(","))
  .split(",")
  .map((s) => s.trim())
  .filter((s) => s !== "");
for (const e of ESCENARIOS) {
  if (!ESCENARIOS_VALIDOS.includes(e)) {
    throw new Error(`Escenario desconocido: ${e}. Válidos: ${ESCENARIOS_VALIDOS.join(", ")}.`);
  }
}

// open() resuelve relativo a este archivo (k6/lib/): los datos están en tests/carga/datos.
const DIR_DATOS = __ENV.DIR_DATOS || "../../datos";
export const DATOS = JSON.parse(open(`${DIR_DATOS}/carga.json`));
const ARCHIVO_SESIONES = JSON.parse(open(`${DIR_DATOS}/sesiones.json`));
if (ARCHIVO_SESIONES.baseUrl !== BASE_URL) {
  throw new Error("Las sesiones son de otro BASE_URL: corre `pnpm sesiones` con el mismo BASE_URL.");
}
/** Cookies y CSRF: nunca se imprimen ni van a `resultados/`. */
export const SESIONES = ARCHIVO_SESIONES.sesiones;
if (SESIONES.length === 0) throw new Error("No hay sesiones: corre `pnpm sesiones`.");

/** VUs de navegación + grilla en el pico del perfil `carga` (P-2 de la spec: 50 ≈ 10 estudios × 5 personas). */
const VUS = entero("VUS", 50);
/** Techo de la rampa del perfil `estres`. */
const VUS_MAX = entero("VUS_MAX", 300);
/** Minutos de la meseta de `carga` y de `pico`. */
const MINUTOS = entero("MINUTOS", 5);
/** Pausa entre ciclos de generar y de cola, en segundos (una persona no genera ni descarga en bucle). */
export const PAUSA_LARGA_S = entero("PAUSA_LARGA_S", 30);

const ESTUDIOS = DATOS.estudios.length;

/** Reparto de los VUs interactivos: 60 % navegan, 40 % trabajan la grilla. */
function reparto(total) {
  const nav = Math.max(1, Math.round(total * 0.6));
  return { navegacion: nav, grilla: Math.max(1, total - nav) };
}

function rampa(objetivo, minutos) {
  return [
    { duration: "1m", target: objetivo },
    { duration: `${minutos}m`, target: objetivo },
    { duration: "30s", target: 0 },
  ];
}

function interactivo(nombre, perfil) {
  if (perfil === "humo") {
    return { executor: "per-vu-iterations", vus: 1, iterations: 2, maxDuration: "5m" };
  }
  if (perfil === "carga") {
    return { executor: "ramping-vus", startVUs: 0, stages: rampa(reparto(VUS)[nombre], MINUTOS), gracefulRampDown: "30s" };
  }
  if (perfil === "estres") {
    const techo = reparto(VUS_MAX)[nombre];
    const escalones = [0.25, 0.5, 0.75, 1].map((f) => ({ duration: "2m", target: Math.max(1, Math.round(techo * f)) }));
    return {
      executor: "ramping-vus",
      startVUs: 0,
      // Cada escalón: subir y sostener, para ver en qué nivel se rompen los umbrales.
      stages: escalones.flatMap((e) => [e, { duration: "1m", target: e.target }]).concat([{ duration: "30s", target: 0 }]),
      gracefulRampDown: "30s",
    };
  }
  // pico: base del 10 %, subida brusca al 100 % en 30 s, meseta y bajada.
  const objetivo = reparto(VUS)[nombre];
  return {
    executor: "ramping-vus",
    startVUs: 0,
    stages: [
      { duration: "30s", target: Math.max(1, Math.round(objetivo * 0.1)) },
      { duration: "1m", target: Math.max(1, Math.round(objetivo * 0.1)) },
      { duration: "30s", target: objetivo },
      { duration: `${MINUTOS}m`, target: objetivo },
      { duration: "30s", target: Math.max(1, Math.round(objetivo * 0.1)) },
      { duration: "1m", target: 0 },
    ],
    gracefulRampDown: "30s",
  };
}

/** Generar y cola: un VU por estudio sembrado (una persona por estudio genera o descarga a la vez). */
function porEstudio(perfil) {
  if (perfil === "humo") return { executor: "per-vu-iterations", vus: 1, iterations: 1, maxDuration: "5m" };
  const minutos = perfil === "estres" ? 12 : perfil === "pico" ? MINUTOS + 4 : MINUTOS + 2;
  return { executor: "constant-vus", vus: ESTUDIOS, duration: `${minutos}m` };
}

export function escenarios() {
  const salida = {};
  for (const e of ESCENARIOS) {
    const base = e === "navegacion" || e === "grilla" ? interactivo(e, PERFIL) : porEstudio(PERFIL);
    salida[e] = { ...base, exec: e, tags: { escenario: e } };
  }
  return salida;
}

/** Nombre lógico de cada petición por escenario (etiqueta `nombre` de lib/http.js). */
export const NOMBRES = {
  navegacion: [
    "auth/sesion",
    "acceso/yo",
    "notificaciones/no-leidas",
    "clientes",
    "notificaciones",
    "trabajos/resumen",
    "compras/resumen",
    "ventas/resumen",
  ],
  grilla: ["compras/bloque", "compras/resumen", "compras/detalle", "compras/editar", "ventas/todas", "ventas/resumen", "ventas/detalle"],
  generar: [
    "compras/archivos/previo",
    "ventas/archivos/previo",
    "compras/estado/reabrir",
    "ventas/estado/reabrir",
    "compras/archivos/generar",
    "ventas/archivos/generar",
    "trabajos/generar",
  ],
  cola: ["compras/descargar", "trabajos/cola"],
};

/** Umbrales (CA-3). Solo los de los escenarios activos, para no evaluar métricas sin datos. */
export function umbrales() {
  const u = {
    http_req_failed: ["rate<0.01"],
    respuestas_429: ["count==0"],
  };
  const activo = (e) => ESCENARIOS.includes(e);
  if (activo("navegacion") || activo("grilla")) {
    // RNF-034: p95 < 300 ms en operaciones que no tocan SUNAT.
    u["http_req_duration{limite:api}"] = ["p(95)<300"];
  }
  if (activo("grilla")) {
    // RNF-031 (parte de API): el periodo de 5.000 filas completo en < 2 s. RNF-032: lupa < 500 ms.
    u.grilla_carga_compras = ["p(95)<2000"];
    u.grilla_carga_ventas = ["p(95)<2000"];
    u["http_req_duration{limite:lupa}"] = ["p(95)<500"];
  }
  if (activo("generar")) {
    // RNF-035: generación del TXT/ZIP < 5 s (desde el POST hasta el trabajo completado).
    u.generar_archivo = ["p(95)<5000"];
    u.generar_fallidos = ["count==0"];
  }
  if (activo("cola")) {
    // CA-5: ningún trabajo del lote termina en error.
    u.cola_trabajos_fallidos = ["count==0"];
    u.cola_lote = ["max>=0"];
  }
  // Submétricas por escenario y por petición para el resumen y `comparar` (umbrales que siempre pasan).
  for (const e of ESCENARIOS) {
    u[`http_req_duration{escenario:${e}}`] = ["max>=0"];
    u[`http_reqs{escenario:${e}}`] = ["count>=0"];
    u[`http_req_failed{escenario:${e}}`] = ["rate>=0"];
    for (const n of NOMBRES[e]) {
      u[`http_req_duration{nombre:${n}}`] = ["max>=0"];
      u[`http_reqs{nombre:${n}}`] = ["count>=0"];
    }
  }
  return u;
}
