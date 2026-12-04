// Spec 044 · T7 (H-044-1-1): tope de filas sobre los bytes, con el criterio de línea de `leerTxt`.
import { describe, expect, it } from "vitest";
import { superaFilasTxt } from "./contar-filas.js";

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
