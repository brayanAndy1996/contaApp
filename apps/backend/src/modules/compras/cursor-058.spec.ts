// Spec 058 (T5, R-3). El cursor de un orden que no es el de siempre: `{ o, d, k }`, los tres o ninguno.
import { describe, expect, it } from "vitest";
import { codificarCursor, decodificarCursor } from "./cursor.js";

const POSICION = { fecha: "2026-10-02", serie: "F001", numero: "1040", id: "0198f2a0-7b1c-7d2e-8f3a-123456789abc" };
const F = { f: "2026-10-02", s: "F001", n: "1040", i: POSICION.id };
const crudo = (v: unknown): string => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");

describe("cursor con orden", () => {
  it.each([
    { orden: "total", sentido: "desc", clave: "118.00" },
    { orden: "proveedor", sentido: "asc", clave: null },
    { orden: "vencimiento", sentido: "asc", clave: "2026-10-31" },
  ] as const)("ida y vuelta: $orden $sentido", (o) => {
    expect(decodificarCursor(codificarCursor({ ...POSICION, ...o }))).toEqual({ ...POSICION, ...o });
  });

  it.each([
    ["falta la clave", { ...F, o: "total", d: "asc" }],
    ["falta el orden", { ...F, d: "asc", k: "1.00" }],
    ["clave que no es texto", { ...F, o: "total", d: "asc", k: 1 }],
    ["fecha del año 0 en la clave", { ...F, o: "fecha", d: "desc", k: "0000-01-01" }],
    ["fecha del año 0 en la posición", { ...F, f: "0000-01-01" }],
  ])("rechaza con solicitud_invalida: %s", (_n, v) => {
    expect(() => decodificarCursor(crudo(v))).toThrow(expect.objectContaining({ codigo: "solicitud_invalida" }) as Error);
  });
});
