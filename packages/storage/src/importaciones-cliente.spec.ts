// Spec 044 (T4): `importacionDelCliente`, la guarda con que el backend y el worker borran el archivo temporal de un trabajo
// `sire.propuesta.importar` cancelado: solo una ruta de `importaciones/` del mismo estudio y cliente.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { importacionDelCliente, rutaImportacion } from "./index.js";

const T = randomUUID();
const C = randomUUID();

describe("importacionDelCliente", () => {
  it("devuelve la ruta del mismo estudio y cliente (también con los ids en mayúsculas)", () => {
    const r = rutaImportacion(T, C, randomUUID());
    expect(importacionDelCliente(r, T, C)).toBe(r);
    expect(importacionDelCliente(r, T.toUpperCase(), C.toUpperCase())).toBe(r);
  });

  it.each([
    ["otro cliente", rutaImportacion(T, randomUUID(), randomUUID())],
    ["otro estudio", rutaImportacion(randomUUID(), C, randomUUID())],
    ["otra área", `xml/${T}/${C}/${randomUUID()}.xml`],
    ["con «..»", `importaciones/${T}/${C}/../${randomUUID()}`],
    ["con extensión", `${rutaImportacion(T, C, randomUUID())}.txt`],
    ["un número", 1],
    ["ausente", undefined],
  ])("rechaza %s con null", (_n, objeto) => {
    expect(importacionDelCliente(objeto, T, C)).toBeNull();
  });
});
