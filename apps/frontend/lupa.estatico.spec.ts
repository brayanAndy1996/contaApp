import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Pruebas estáticas de `components/lupa/` (spec 034, T2; D-6, CA-10): las mismas reglas que `compras.estatico.spec.ts`
// para el armazón y las piezas compartidas por las lupas de compras y ventas.
// - Solo importan `@contapp/shared` (y librerías externas) y nada fuera de `apps/frontend`.
// - No convierten ni formatean montos con `number`, ni declaran campos monetarios como `number`.
// - No inyectan HTML del SIRE ni del XML (razón social, glosa y descripción son texto no confiable que React escapa).

const RAIZ = dirname(fileURLToPath(import.meta.url));
const CARPETA = join(RAIZ, "components/lupa");

function archivos(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) return archivos(ruta);
    return /\.(ts|tsx)$/.test(nombre) && !/\.spec\.(ts|tsx)$/.test(nombre) ? [ruta] : [];
  });
}

const sinComentarios = (fuente: string): string =>
  fuente.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

function especificadores(fuente: string): string[] {
  const limpia = sinComentarios(fuente);
  const patrones = [
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  ];
  return patrones.flatMap((p) => [...limpia.matchAll(p)].map((m) => m[1]!));
}

const CODIGO = archivos(CARPETA).map((ruta) => ({
  ruta: relative(RAIZ, ruta),
  archivo: ruta,
  texto: sinComentarios(readFileSync(ruta, "utf8")),
}));

describe("components/lupa/ · reglas de las lupas (034 D-6, CA-10)", () => {
  it("hay código compartido que revisar", () => {
    expect(CODIGO.length).toBeGreaterThanOrEqual(1);
  });

  it("solo importa @contapp/shared y no sale de apps/frontend", () => {
    const infracciones: string[] = [];
    for (const { ruta, archivo } of CODIGO) {
      for (const spec of especificadores(readFileSync(archivo, "utf8"))) {
        if (spec.startsWith("@contapp/") && spec !== "@contapp/shared") infracciones.push(`${ruta} → ${spec}`);
        else if (spec.startsWith(".")) {
          const destino = resolve(dirname(archivo), spec);
          if (destino !== RAIZ && !destino.startsWith(RAIZ + sep)) infracciones.push(`${ruta} → ${spec}`);
        } else if (/(^|\/)(packages|apps\/(backend|worker))\//.test(spec) || spec === "decimal.js") {
          infracciones.push(`${ruta} → ${spec}`);
        }
      }
    }
    expect(infracciones).toEqual([]);
  });

  it("no convierte ni formatea montos con number (parseFloat, parseInt, Number(, toFixed, toLocaleString, Intl.NumberFormat, Decimal)", () => {
    const prohibido =
      /\bparseFloat\b|\bparseInt\b|\bNumber\s*[(.]|\.toFixed\s*\(|\.toLocaleString\s*\(|Intl\.NumberFormat|\btoNumber\s*\(|\bnew\s+Decimal\b|from\s+["']decimal\.js["']/;
    expect(CODIGO.filter((c) => prohibido.test(c.texto)).map((c) => c.ruta)).toEqual([]);
  });

  it("ningún campo monetario se declara como number", () => {
    const monetario =
      /\b(monto|montos|total|totales|igv|bi[A-Z]\w*|isc|icbper|importe|saldo|casillero\w*|suma|base)\w*\s*\??\s*:\s*number\b/i;
    expect(CODIGO.filter((c) => monetario.test(c.texto)).map((c) => c.ruta)).toEqual([]);
  });

  it("no inyecta HTML (dangerouslySetInnerHTML, innerHTML, outerHTML, insertAdjacentHTML)", () => {
    const infracciones = CODIGO.filter((c) =>
      /dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML/.test(c.texto),
    ).map((c) => c.ruta);
    expect(infracciones).toEqual([]);
  });
});
