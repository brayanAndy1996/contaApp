import { describe, expect, it } from "vitest";
import { EntornoInvalidoError, leerEntorno } from "./entorno.js";

// Spec 032 (D-30, F-2): el backend lee `SIRE_ESCRITURA` (solo configuración, no habla con SUNAT) para que el interruptor global
// apague el botón y los 409 `escritura_apagada`. Mismos valores que el worker: ausente u `off` -> off; `mock`; `http`. Otro valor impide
// arrancar y el error nombra la variable, nunca el valor.
const TOTP_CLAVE = `1:${Buffer.alloc(32, 7).toString("base64")}`;
const BASE = { APP_ORIGIN: "http://localhost:3000", TOTP_CLAVE };

describe("032 D-30 · SIRE_ESCRITURA en el entorno del backend", () => {
  it("ausente: off (por defecto)", () => {
    expect(leerEntorno(BASE).escrituraSire).toBe("off");
  });

  it.each(["off", "mock", "http"] as const)("%s se acepta tal cual", (valor) => {
    expect(leerEntorno({ ...BASE, SIRE_ESCRITURA: valor }).escrituraSire).toBe(valor);
  });

  it.each(["", "on", "MOCK", " mock", "true", "1", "http://secreto.example"])(
    "el valor %j no arranca y el mensaje nombra la variable sin imprimir el valor",
    (valor) => {
      let error: unknown;
      try {
        leerEntorno({ ...BASE, SIRE_ESCRITURA: valor });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(EntornoInvalidoError);
      const mensaje = (error as Error).message;
      expect(mensaje).toContain("SIRE_ESCRITURA");
      if (valor.length > 0) expect(mensaje).not.toContain(valor);
    },
  );
});
