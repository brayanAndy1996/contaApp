// Lectura de un `.xlsx` descargado para los flujos (spec 059a), sin usar el escritor de la aplicación: `unzip` y el XML
// de cada hoja (celdas de texto en línea y celdas numéricas). No es un lector general.
import { execFileSync } from "node:child_process";

export interface CeldaLeida {
  readonly tipo: "texto" | "numero";
  readonly valor: string;
}

export interface LibroLeido {
  /** Nombres de las hojas, en orden. */
  readonly hojas: readonly string[];
  /** Filas de la hoja `i` (la cabecera incluida): cada una, columna («A», «B»…) → celda. */
  readonly filas: readonly (readonly ReadonlyMap<string, CeldaLeida>[])[];
  /** `true` si alguna hoja tiene una fórmula (`<f>`). */
  readonly conFormulas: boolean;
}

const desescapar = (t: string): string =>
  t
    .replaceAll("&#13;", "\r")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

export function leerXlsx(ruta: string): LibroLeido {
  const entrada = (nombre: string): string =>
    execFileSync("unzip", ["-p", ruta, nombre]).toString("utf8");
  const hojas = [
    ...entrada("xl/workbook.xml").matchAll(/<sheet name="([^"]*)"/g),
  ].map((m) => desescapar(m[1] ?? ""));
  let conFormulas = false;
  const filas = hojas.map((_, i) => {
    const xml = entrada(`xl/worksheets/sheet${i + 1}.xml`);
    if (/<f[\s>/]/.test(xml)) conFormulas = true;
    return [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((fila) => {
      const celdas = new Map<string, CeldaLeida>();
      for (const c of (fila[1] ?? "").matchAll(
        /<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/gs,
      )) {
        const esTexto = /t="inlineStr"/.test(c[2] ?? "");
        const valor = (esTexto ? /<t[^>]*>(.*?)<\/t>/s : /<v>(.*?)<\/v>/s).exec(
          c[3] ?? "",
        )?.[1];
        celdas.set(c[1] ?? "", {
          tipo: esTexto ? "texto" : "numero",
          valor: desescapar(valor ?? ""),
        });
      }
      return celdas;
    });
  });
  return { hojas, filas, conFormulas };
}

/** Los valores de una fila por título de columna de la cabecera; las celdas vacías, `""`. */
export function porTitulo(
  filas: readonly ReadonlyMap<string, CeldaLeida>[],
): Record<string, string>[] {
  const [cabecera, ...datos] = filas;
  return datos.map((fila) =>
    Object.fromEntries(
      [...(cabecera ?? new Map<string, CeldaLeida>())].map(([col, titulo]) => [
        titulo.valor,
        fila.get(col)?.valor ?? "",
      ]),
    ),
  );
}
