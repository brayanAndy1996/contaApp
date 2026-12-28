// Control: el repositorio es público y no publica RUC reales. Falla si un archivo versionado de texto (o su
// nombre) trae un RUC con dígito verificador válido, prefijo 10, 15, 17 o 20, que no esté en los catálogos.
// Sin dependencias. Uso: `pnpm rucs:control`. Corre en el job `ci`. Ver fixtures/LEEME.md.
// La salida dice archivo y línea, no el número: el registro de CI también es público.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

const CATALOGOS = ["fixtures/rucs-prueba.json", "fixtures/rucs-inventados.json"];
const PESOS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
/** Un bloque alfanumérico así de largo con letras es un hash, un base64 o un identificador, no un RUC. */
const LARGO_DE_HASH = 24;

function esRuc(cifras) {
  if (!/^(10|15|17|20)\d{9}$/.test(cifras)) return false;
  const suma = PESOS.reduce((total, peso, i) => total + peso * Number(cifras[i]), 0);
  return (11 - (suma % 11)) % 10 === Number(cifras[10]);
}

/** RUC escritos en una línea: exactamente 11 cifras seguidas (un número más largo no cuenta). */
function rucsDe(linea) {
  // `\n`, `\t` y `\r` escritos como escape (cadenas de JS y JSON) separan: no son letras pegadas al número.
  const bloques = linea.replace(/\\[ntr]/g, " ").match(/[0-9A-Za-z]+/g) ?? [];
  return bloques.flatMap((bloque) => {
    // Nombres de archivo del SIRE: LE + RUC + periodo y más cifras.
    const sire = /^LE(\d{11})\d{6}/.exec(bloque);
    if (sire) return esRuc(sire[1]) ? [sire[1]] : [];
    if (bloque.length >= LARGO_DE_HASH && /[A-Za-z]/.test(bloque)) return [];
    return (bloque.match(/\d+/g) ?? []).filter(esRuc);
  });
}

const catalogados = new Set(
  CATALOGOS.flatMap((ruta) => JSON.parse(readFileSync(ruta, "utf8")).map((fila) => fila.ruc)),
);
const versionados = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter(Boolean);

const hallazgos = [];
let revisados = 0;
for (const ruta of versionados) {
  if (rucsDe(ruta).some((ruc) => !catalogados.has(ruc))) hallazgos.push(`${ruta} (en el nombre)`);
  // Un archivo borrado y aún en el índice, un enlace o un submódulo no tienen texto propio que revisar.
  if (!lstatSync(ruta, { throwIfNoEntry: false })?.isFile()) continue;
  const datos = readFileSync(ruta);
  if (datos.subarray(0, 8000).includes(0)) continue; // binario (mismo criterio que git)
  revisados += 1;
  datos
    .toString("utf8")
    .split("\n")
    .forEach((linea, i) => {
      if (rucsDe(linea).some((ruc) => !catalogados.has(ruc))) hallazgos.push(`${ruta}:${i + 1}`);
    });
}

if (hallazgos.length > 0) {
  console.error(`control de RUC: FALLA · ${hallazgos.length} línea(s) con un RUC válido fuera de los catálogos`);
  for (const hallazgo of hallazgos) console.error(`  ${hallazgo}`);
  console.error(`Usa un RUC de ${CATALOGOS[0]} o, si inventas uno, anótalo en ${CATALOGOS[1]}.`);
  process.exit(1);
}
console.log(`control de RUC: OK · ${revisados} archivos de texto, ${catalogados.size} RUC catalogados`);
