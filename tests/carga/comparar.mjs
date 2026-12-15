// Spec 048 (CA-9) · Junta varias corridas (`resultados/*.json`) en tablas Markdown: servidor × escenario y
// servidor × tiempo de flujo, con los umbrales que no se cumplieron.
//
// Uso: node comparar.mjs [archivo.json ...] [--perfil=carga] [--salida=resultados/comparacion.md]
// Sin archivos, toma todos los de `resultados/`.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const valor = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const perfil = valor("perfil");
const salida = valor("salida");
let archivos = args.filter((a) => !a.startsWith("--"));
if (archivos.length === 0) {
  archivos = readdirSync("resultados")
    .filter((f) => f.endsWith(".json"))
    .map((f) => join("resultados", f));
}

const corridas = archivos
  .map((f) => ({ archivo: f, ...JSON.parse(readFileSync(f, "utf8")) }))
  .filter((r) => r.version === 1 && (perfil === undefined || r.perfil === perfil))
  .sort((a, b) => a.perfil.localeCompare(b.perfil) || a.servidor.localeCompare(b.servidor) || a.fecha.localeCompare(b.fecha));

if (corridas.length < 2) {
  console.error("comparar: hacen falta al menos 2 corridas (archivos JSON de resultados/).");
  process.exit(1);
}

const ms = (x) => (x === null || x === undefined ? "—" : `${Math.round(x)}`);
const pct = (x) => `${(x * 100).toFixed(2)} %`;
const corrida = (r) => `${r.servidor} · ${r.perfil} · ${r.fecha.slice(0, 16).replace("T", " ")}`;
const escenarios = [...new Set(corridas.flatMap((r) => Object.keys(r.porEscenario)))];
const tiempos = [...new Set(corridas.flatMap((r) => Object.keys(r.tiempos)))];

const l = ["# Comparación de servidores", ""];
l.push("## Resumen", "", "| Corrida | VUs máx. | req/s | Errores | 429 | Umbrales que no cumplen |", "|---|---|---|---|---|---|");
for (const r of corridas) {
  const fallan = r.umbrales.filter((u) => !u.ok).map((u) => `${u.metrica} ${u.expr}`);
  l.push(
    `| ${corrida(r)} | ${r.vusMax ?? "—"} | ${r.total.rps.toFixed(1)} | ${pct(r.total.errores)} | ${r.contadores.respuestas_429} | ${fallan.length === 0 ? "ninguno" : fallan.join("<br>")} |`,
  );
}

l.push("", "## p95 por escenario (ms) · req/s · errores", "");
l.push(`| Corrida | ${escenarios.join(" | ")} |`, `|---|${escenarios.map(() => "---").join("|")}|`);
for (const r of corridas) {
  const celdas = escenarios.map((e) => {
    const x = r.porEscenario[e];
    return x === undefined ? "—" : `${ms(x.duracion?.p95)} · ${x.rps.toFixed(1)} · ${pct(x.errores)}`;
  });
  l.push(`| ${corrida(r)} | ${celdas.join(" | ")} |`);
}

if (tiempos.length > 0) {
  l.push("", "## Tiempos de flujo, p95 (ms)", "");
  l.push(`| Corrida | ${tiempos.join(" | ")} |`, `|---|${tiempos.map(() => "---").join("|")}|`);
  for (const r of corridas) l.push(`| ${corrida(r)} | ${tiempos.map((t) => ms(r.tiempos[t]?.p95)).join(" | ")} |`);
}

const peticiones = [...new Set(corridas.flatMap((r) => Object.keys(r.porPeticion)))];
l.push("", "## p95 por petición (ms)", "");
l.push(`| Petición | ${corridas.map(corrida).join(" | ")} |`, `|---|${corridas.map(() => "---").join("|")}|`);
for (const p of peticiones) l.push(`| ${p} | ${corridas.map((r) => ms(r.porPeticion[p]?.p95)).join(" | ")} |`);

const texto = `${l.join("\n")}\n`;
if (salida === undefined) process.stdout.write(texto);
else {
  writeFileSync(salida, texto);
  console.log(`comparar: ${corridas.length} corridas en ${salida}.`);
}
