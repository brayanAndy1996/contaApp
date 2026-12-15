// Spec 048 · Escenarios que pasan por el worker: `generar` (previo + TXT/ZIP de 5.000 filas, RNF-035) y `cola`
// (descarga mock de la propuesta de un lote de clientes, CA-5). Un VU por estudio.
import { sleep } from "k6";
import exec from "k6/execution";
import { Counter, Trend } from "k6/metrics";
import { DATOS, PAUSA_LARGA_S, PERFIL } from "../lib/config.js";
import { escribir, json, obtener, sesionDelEstudio } from "../lib/http.js";

const generarArchivo = new Trend("generar_archivo", true);
const generarFallidos = new Counter("generar_fallidos");
const generarOmitidos = new Counter("generar_omitidos");
const colaLote = new Trend("cola_lote", true);
const colaTrabajos = new Counter("cola_trabajos");
const colaFallidos = new Counter("cola_trabajos_fallidos");

const TERMINALES = ["completado", "error", "cancelado"];
const TOPE_GENERAR_MS = 120_000;
const TOPE_COLA_MS = 15 * 60_000;

/** El estudio del VU: con un VU por estudio, cada uno trabaja el suyo. */
function estudioDelVu() {
  return DATOS.estudios[(exec.vu.idInTest - 1) % DATOS.estudios.length];
}

function pausaLarga() {
  if (PERFIL !== "humo") sleep(PAUSA_LARGA_S);
}

/** Espera a que terminen los trabajos `ids` (sondeo de /trabajos, que trae los 100 más recientes del estudio). */
function esperarTrabajos(s, ids, clienteDe, tope, nombre, limite) {
  const finales = new Map();
  const inicio = Date.now();
  while (finales.size < ids.length && Date.now() - inicio < tope) {
    sleep(0.5);
    const lista = json(obtener(s, "/trabajos", nombre, limite)) || [];
    for (const t of lista) {
      if (ids.includes(t.id) && TERMINALES.includes(t.estado)) finales.set(t.id, t);
    }
    // Más de 100 trabajos en el estudio: los que no salen en el listado se consultan por cliente.
    if (lista.length >= 100) {
      for (const id of ids) {
        if (finales.has(id)) continue;
        const porCliente = json(obtener(s, `/trabajos?clienteId=${clienteDe(id)}`, nombre, limite)) || [];
        const t = porCliente.find((x) => x.id === id);
        if (t !== undefined && TERMINALES.includes(t.estado)) finales.set(id, t);
      }
    }
  }
  return finales;
}

export function generar() {
  const e = estudioDelVu();
  const s = sesionDelEstudio(e.tenantId);
  const libro = exec.vu.iterationInScenario % 2 === 0 ? "compras" : "ventas";
  // Cliente propio de este escenario: si `grilla` editara el mismo periodo entre el previo y la generación, el worker
  // rechazaría el trabajo por resumen cambiado (diseño de 012b), y eso no es una falla del servidor.
  const g = e.generar;
  const periodo = `/clientes/${g.clienteId}/periodos/${g.periodo}/${libro}`;
  const base = `${periodo}/archivos`;

  let previo = json(obtener(s, `${base}/previo`, `${libro}/archivos/previo`, "generar"));
  if (previo !== null && previo.motivo === "periodo_generado") {
    // Ya se generó en una iteración o corrida anterior: se reabre, como haría el contador para regenerar.
    escribir(s, "POST", `${periodo}/estado/reabrir`, { estadoVisto: "generado" }, `${libro}/estado/reabrir`, "generar");
    previo = json(obtener(s, `${base}/previo`, `${libro}/archivos/previo`, "generar"));
  }
  if (previo === null || !previo.generable) {
    // Un periodo no generable (p. ej. errores de prevalidación) no es una falla del servidor: se cuenta aparte.
    console.warn(`generar ${libro}: previo no generable (${previo === null ? "sin respuesta" : previo.motivo})`);
    generarOmitidos.add(1, { libro });
    pausaLarga();
    return;
  }
  const inicio = Date.now();
  const r = escribir(
    s,
    "POST",
    base,
    { estadoVisto: previo.estado.estado, huella: previo.huella },
    `${libro}/archivos/generar`,
    "generar",
  );
  const cuerpo = json(r);
  if (cuerpo === null) {
    if (r.status !== 409) generarFallidos.add(1, { libro });
    pausaLarga();
    return;
  }
  const finales = esperarTrabajos(s, [cuerpo.trabajoId], () => g.clienteId, TOPE_GENERAR_MS, "trabajos/generar", "generar");
  const t = finales.get(cuerpo.trabajoId);
  if (t === undefined || t.estado !== "completado") {
    generarFallidos.add(1, { libro });
    const como = t === undefined ? "tiempo agotado" : `${t.estado} (${t.motivo ?? "sin motivo"})`;
    console.warn(`generar ${libro}: el trabajo terminó en ${como}`);
  } else {
    generarArchivo.add(Date.now() - inicio, { libro });
  }
  pausaLarga();
}

export function cola() {
  const e = estudioDelVu();
  const s = sesionDelEstudio(e.tenantId);
  if (e.cola.length === 0) {
    console.warn("cola: el estudio no tiene clientes de cola (siembra con --clientes-cola > 0).");
    return;
  }
  const inicio = Date.now();
  const ids = [];
  const clienteDe = new Map();
  for (const c of e.cola) {
    const cuerpo = json(
      escribir(s, "POST", `/clientes/${c.clienteId}/periodos/${DATOS.periodo}/compras/descargar`, undefined, "compras/descargar", "cola"),
    );
    if (cuerpo !== null) {
      ids.push(cuerpo.trabajoId);
      clienteDe.set(cuerpo.trabajoId, c.clienteId);
    }
  }
  colaTrabajos.add(ids.length);
  const finales = esperarTrabajos(s, ids, (id) => clienteDe.get(id), TOPE_COLA_MS, "trabajos/cola", "cola");
  colaLote.add(Date.now() - inicio, { trabajos: String(ids.length) });
  let fallidos = ids.length - finales.size; // sin estado final dentro del tope
  for (const t of finales.values()) if (t.estado !== "completado") fallidos += 1;
  if (fallidos > 0) {
    colaFallidos.add(fallidos);
    console.warn(`cola: ${fallidos} de ${ids.length} trabajos sin completar`);
  }
  pausaLarga();
}
