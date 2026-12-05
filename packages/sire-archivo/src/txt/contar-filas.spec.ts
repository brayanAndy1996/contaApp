// Spec 044 · T7 (H-044-1-1): tope de filas sobre los bytes, con el criterio de línea de `leerTxt`.
import { describe, expect, it } from "vitest";
import { MAX_COLUMNAS, superaFilasTxt } from "./contar-filas.js";

const txt = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "utf8"));

describe("superaFilasTxt", () => {
  it("cuenta las filas de datos sin el encabezado, el BOM ni las líneas vacías (`\\n` y `\\r\\n`)", () => {
    const bytes = txt("﻿\r\nA|B\r\n1|2\r\n\n3|4\n");
    expect(superaFilasTxt(bytes, 2)).toBe(false);
    expect(superaFilasTxt(txt("A|B\n1|2"), 1)).toBe(false);
    expect(superaFilasTxt(new Uint8Array(0), 0)).toBe(false);
  });

  it("supera el tope con una fila de más", () => {
    expect(superaFilasTxt(txt("﻿\r\nA|B\r\n1|2\r\n\n3|4\n"), 1)).toBe(true);
    expect(superaFilasTxt(txt("A|B\n1|2\n3|4\n5|6"), 2)).toBe(true);
  });
});

describe("superaFilasTxt · tope de celdas (H-044-2-1)", () => {
  it("una línea con más celdas que `tope` filas enteras supera el tope aunque sea una sola línea", () => {
    // Filas separadas solo por `\r`: una línea para el conteo de saltos, muchas celdas para `leerTxt`.
    // Tope 2 con 2 columnas: caben 2 × 3 = 6 celdas de datos; las filas unidas por `\r` comparten la celda del borde.
    expect(superaFilasTxt(txt("A|B\n" + "1|2\r".repeat(5)), 2)).toBe(false);
    expect(superaFilasTxt(txt("A|B\n" + "1|2\r".repeat(6)), 2)).toBe(true);
    expect(superaFilasTxt(txt("A|B\n" + "|".repeat(1_000)), 20_000)).toBe(false);
    expect(superaFilasTxt(txt("A|B\n" + "|".repeat(1_000_000)), 20_000)).toBe(true);
  });

  it("acepta el máximo exacto de filas válidas con `|` final y un encabezado sin él", () => {
    expect(superaFilasTxt(txt("A|B\n1|2|\n3|4|\n"), 2)).toBe(false);
    expect(superaFilasTxt(txt("A|B|\n1|2|\n3|4|"), 2)).toBe(false);
  });

  it("un encabezado de más de MAX_COLUMNAS celdas supera el tope; justo MAX_COLUMNAS, no", () => {
    expect(superaFilasTxt(txt("A|".repeat(MAX_COLUMNAS - 1) + "A\n1\n"), 10)).toBe(false);
    expect(superaFilasTxt(txt("A|".repeat(MAX_COLUMNAS) + "A\n1\n"), 10)).toBe(true);
    expect(superaFilasTxt(txt("|".repeat(5_000_000)), 20_000)).toBe(true);
  });

  it("muchas líneas sin `|` no recorren el archivo una vez por línea", () => {
    const inicio = Date.now();
    expect(superaFilasTxt(txt("A|B\n" + ("x".repeat(3000) + "\n").repeat(20_000)), 20_000)).toBe(false);
    expect(Date.now() - inicio).toBeLessThan(2000);
  });
});
