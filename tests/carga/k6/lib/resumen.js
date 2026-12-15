// Spec 048 (CA-1, CA-8, CA-9) · Resumen de la corrida: JSON comparable y Markdown en `resultados/`, y una tabla corta
// en la consola. Solo se copian métricas: nunca `setup_data`, cookies, CSRF ni cuerpos de respuesta.
import { ESCENARIOS, ETIQUETA_SERVIDOR, NOMBRES, PERFIL } from "./config.js";

const DIR_RESULTADOS = __ENV.DIR_RESULTADOS || "resultados";

const TENDENCIAS_PROPIAS = ["grilla_carga_compras", "grilla_carga_ventas", "generar_archivo", "cola_lote"];
const CONTADORES_PROPIOS = [
  "respuestas_429",
  "respuestas_error",
  "generar_fallidos",
  "generar_omitidos",
  "cola_trabajos",
  "cola_trabajos_fallidos",
];

function marca() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

function tendencia(m) {
  if (m === undefined) return null;
  const v = m.values;
  return { p50: v.med, p90: v["p(90)"], p95: v["p(95)"], p99: v["p(99)"], max: v.max, prom: v.avg };
}

function umbrales(data) {
  const salida = [];
  for (const [metrica, m] of Object.entries(data.metrics)) {
    for (const [expr, r] of Object.entries(m.thresholds || {})) {
      // Los umbrales «siempre pasa» solo sirven para desglosar submétricas: no se listan.
      if (/^(max>=0|count>=0|rate>=0)$/.test(expr)) continue;
      salida.push({ metrica, expr, ok: r.ok });
    }
  }
  return salida;
}

function construir(data) {
  const m = data.metrics;
  const duracionS = data.state.testRunDurationMs / 1000;
  const escenarios = {};
  for (const e of ESCENARIOS) {
    const reqs = m[`http_reqs{escenario:${e}}`];
    const fallidas = m[`http_req_failed{escenario:${e}}`];
    escenarios[e] = {
      peticiones: reqs ? reqs.values.count : 0,
      rps: reqs ? reqs.values.count / duracionS : 0,
      errores: fallidas ? fallidas.values.rate : 0,
      duracion: tendencia(m[`http_req_duration{escenario:${e}}`]),
    };
  }
  const peticiones = {};
  for (const e of ESCENARIOS) {
    for (const n of NOMBRES[e]) {
      const cuenta = m[`http_reqs{nombre:${n}}`];
      if (cuenta === undefined || cuenta.values.count === 0) continue; // sin peticiones en esta corrida
      peticiones[n] = { peticiones: cuenta.values.count, ...tendencia(m[`http_req_duration{nombre:${n}}`]) };
    }
  }
  const propias = {};
  // Una tendencia sin muestras sale con todo en 0: se omite.
  for (const n of TENDENCIAS_PROPIAS) if (m[n] && m[n].values.max > 0) propias[n] = tendencia(m[n]);
  const contadores = {};
  for (const n of CONTADORES_PROPIOS) contadores[n] = m[n] ? m[n].values.count : 0;
  return {
    version: 1,
    servidor: ETIQUETA_SERVIDOR,
    perfil: PERFIL,
    escenarios: ESCENARIOS,
    fecha: new Date().toISOString(),
    duracionS,
    vusMax: m.vus_max ? m.vus_max.values.max : null,
    total: {
      peticiones: m.http_reqs ? m.http_reqs.values.count : 0,
      rps: m.http_reqs ? m.http_reqs.values.rate : 0,
      errores: m.http_req_failed ? m.http_req_failed.values.rate : 0,
    },
    porEscenario: escenarios,
    porPeticion: peticiones,
    tiempos: propias,
    contadores,
    umbrales: umbrales(data),
  };
}

const ms = (x) => (x === null || x === undefined ? "—" : `${Math.round(x)} ms`);
const pct = (x) => `${(x * 100).toFixed(2)} %`;

function markdown(r) {
  const l = [];
  l.push(`# Carga · ${r.servidor} · ${r.perfil}`, "");
  l.push(`${r.fecha} · ${Math.round(r.duracionS)} s · VUs máx. ${r.vusMax} · ${r.total.peticiones} peticiones · ${r.total.rps.toFixed(1)} req/s · errores ${pct(r.total.errores)}`, "");
  l.push("## Umbrales", "", "| Métrica | Umbral | Resultado |", "|---|---|---|");
  for (const u of r.umbrales) l.push(`| ${u.metrica} | ${u.expr} | ${u.ok ? "cumple" : "**NO cumple**"} |`);
  l.push("", "## Por escenario", "", "| Escenario | Peticiones | req/s | p50 | p95 | p99 | Errores |", "|---|---|---|---|---|---|---|");
  for (const [e, x] of Object.entries(r.porEscenario)) {
    const d = x.duracion || {};
    l.push(`| ${e} | ${x.peticiones} | ${x.rps.toFixed(1)} | ${ms(d.p50)} | ${ms(d.p95)} | ${ms(d.p99)} | ${pct(x.errores)} |`);
  }
  l.push("", "## Tiempos de flujo", "", "| Medida | p50 | p95 | máx. |", "|---|---|---|---|");
  for (const [n, t] of Object.entries(r.tiempos)) l.push(`| ${n} | ${ms(t.p50)} | ${ms(t.p95)} | ${ms(t.max)} |`);
  l.push("", "## Por petición", "", "| Petición | Cantidad | p50 | p95 | p99 | máx. |", "|---|---|---|---|---|---|");
  for (const [n, t] of Object.entries(r.porPeticion)) {
    l.push(`| ${n} | ${t.peticiones} | ${ms(t.p50)} | ${ms(t.p95)} | ${ms(t.p99)} | ${ms(t.max)} |`);
  }
  l.push("", "## Contadores", "");
  for (const [n, v] of Object.entries(r.contadores)) l.push(`- ${n}: ${v}`);
  return `${l.join("\n")}\n`;
}

function consola(r, archivo) {
  const filas = Object.entries(r.porEscenario).map(([e, x]) => {
    const d = x.duracion || {};
    return `  ${e.padEnd(11)} ${String(x.peticiones).padStart(7)} req  p95 ${ms(d.p95).padStart(8)}  errores ${pct(x.errores)}`;
  });
  const fallan = r.umbrales.filter((u) => !u.ok);
  return [
    "",
    `Carga ${r.servidor} · ${r.perfil} · ${r.total.peticiones} peticiones · ${r.total.rps.toFixed(1)} req/s`,
    ...filas,
    fallan.length === 0 ? "  Umbrales: todos cumplen" : `  Umbrales que NO cumplen: ${fallan.map((u) => `${u.metrica} ${u.expr}`).join(" · ")}`,
    `  Resultado: ${archivo}.json y .md`,
    "",
  ].join("\n");
}

export function resumen(data) {
  const r = construir(data);
  const archivo = `${DIR_RESULTADOS}/${ETIQUETA_SERVIDOR}-${PERFIL}-${marca()}`;
  return {
    stdout: consola(r, archivo),
    [`${archivo}.json`]: `${JSON.stringify(r, null, 2)}\n`,
    [`${archivo}.md`]: markdown(r),
  };
}
