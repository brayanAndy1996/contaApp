// Spec 048 · Prueba de carga de ContApp para comparar servidores candidatos. Ver tests/carga/README.md.
//
//   cd tests/carga
//   BASE_URL=http://servidor:4000 APP_ORIGIN=https://app.servidor ETIQUETA_SERVIDOR=vps-2cpu PERFIL=carga k6 run k6/main.js
//
// Variables: BASE_URL y APP_ORIGIN (obligatorias), ETIQUETA_SERVIDOR, PERFIL (humo|carga|estres|pico),
// ESCENARIOS (navegacion,grilla,generar,cola), VUS (50), VUS_MAX (300), MINUTOS (5), PAUSA_LARGA_S (30).
import { escenarios, umbrales } from "./lib/config.js";
import { resumen } from "./lib/resumen.js";

export { grilla, navegacion } from "./escenarios/interactivos.js";
export { cola, generar } from "./escenarios/trabajos.js";

export const options = {
  scenarios: escenarios(),
  thresholds: umbrales(),
  // Las métricas por URL con ids explotarían la cardinalidad: se agrupa por la etiqueta `nombre`.
  systemTags: ["status", "method", "scenario", "expected_response", "error_code"],
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
  // Los bloques de la grilla y el previo pesan cientos de KB: el tope de k6 por defecto (60 s) basta.
  insecureSkipTLSVerify: false,
};

export function handleSummary(data) {
  return resumen(data);
}
