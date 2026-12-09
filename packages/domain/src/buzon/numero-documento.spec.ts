// Spec 046, T3 (CA-11): número de documento de un asunto del buzón. Rojo: sin implementación (T6).
//
// CONTRATO que fijan estas pruebas (lo implementa T6 en `numero-documento.ts`; la migración 0100 rellena las filas existentes con
// una función SQL que debe dar lo mismo, ver tests/aislamiento/buzon-numero-documento.spec.ts):
//   extraerNumeroDocumento(asunto: string): string | null
//   - Reconoce un marcador pegado al número: «N°», «Nº», «N.°», «Nro», «Nro.» o «número»/«numero» (sin distinguir mayúsculas ni
//     tildes), con cualquier cantidad de espacios (o ninguno) entre el marcador y el número.
//   - El número es una corrida de dígitos y guiones que empieza en dígito; no cruza espacios ni letras. Se quitan los guiones
//     del final. Debe quedar de 6 a 30 caracteres (los guiones del medio cuentan); si no, `null` (no se recorta).
//   - Un dígito suelto sin marcador no es número de documento (RUC, fechas, códigos): `null`.
//   - Con varios marcadores válidos, el primero. Nunca lanza; el costo es lineal (sin retroceso catastrófico).
import { describe, expect, it } from "vitest";
import { extraerNumeroDocumento } from "./index";
import { CON_NUMERO, SIN_NUMERO } from "./numero-documento.casos";

describe("extraerNumeroDocumento (CA-11)", () => {
  it.each(CON_NUMERO)("%s", (_nombre, asunto, esperado) => {
    expect(extraerNumeroDocumento(asunto)).toBe(esperado);
  });

  it.each(SIN_NUMERO)("sin número: %s", (_nombre, asunto) => {
    expect(extraerNumeroDocumento(asunto)).toBeNull();
  });

  it("no distingue mayúsculas: el mismo asunto en mayúsculas y en minúsculas da el mismo número", () => {
    for (const [nombre, asunto, esperado] of CON_NUMERO) {
      expect(extraerNumeroDocumento(asunto.toUpperCase()), nombre).toBe(esperado);
      expect(extraerNumeroDocumento(asunto.toLowerCase()), nombre).toBe(esperado);
    }
  });

  it("el resultado es estable: extraer de «N° <número>» devuelve el mismo número", () => {
    for (const [nombre, , esperado] of CON_NUMERO) {
      expect(extraerNumeroDocumento(`N° ${esperado}`), nombre).toBe(esperado);
    }
  });

  it("el resultado no tiene espacios ni letras y cumple 6..30 caracteres", () => {
    for (const [, asunto] of CON_NUMERO) {
      const n = extraerNumeroDocumento(asunto);
      expect(n).not.toBeNull();
      expect(n).toMatch(/^\d[\d-]{4,28}\d$/);
    }
  });

  it("no lanza con entradas raras y devuelve null", () => {
    for (const asunto of [
      "\u0000",
      "N°\u0000123456",
      "😀😀😀",
      "\uD800",
      "N° \uD83D",
      "°°°°°",
      "N N N N N",
    ]) {
      expect(() => extraerNumeroDocumento(asunto), JSON.stringify(asunto)).not.toThrow();
    }
    expect(extraerNumeroDocumento("😀😀😀")).toBeNull();
  });

  it("entradas enormes terminan rápido (sin retroceso catastrófico)", () => {
    const casos = [
      "N° ".repeat(100_000),
      `N° ${"1".repeat(200_000)}`,
      `N° ${"1-".repeat(100_000)}`,
      " ".repeat(200_000) + "N°",
      `N°${" ".repeat(200_000)}x`,
    ];
    const t0 = Date.now();
    for (const a of casos) extraerNumeroDocumento(a);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(extraerNumeroDocumento(`N° ${"1".repeat(200_000)}`)).toBeNull();
  });
});
