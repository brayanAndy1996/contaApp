import {
  ConfiguracionKeyProviderError,
  ContextoAadInvalidoError,
  IntegridadError,
  KekDesconocidaError,
  KeyProviderError,
  RotacionConMockError,
  SobreInvalidoError,
} from "@contapp/crypto/descifrado";
import { ErrorCredencial, ErrorDatosSire, ErrorTransitorio } from "@contapp/sunat";
import { describe, expect, it } from "vitest";
import { PersistenciaCredencialError } from "../credenciales/errores.js";
import { clasificarFallo } from "./clasificar-fallo.js";

describe("clasificarFallo (047)", () => {
  it.each([new KekDesconocidaError(), new SobreInvalidoError(), new ContextoAadInvalidoError(), new IntegridadError()])(
    "credencial guardada ilegible (%o) → ilegible",
    (e) => expect(clasificarFallo(e)).toBe("ilegible"),
  );

  it.each([new KeyProviderError(), new ConfiguracionKeyProviderError(), new RotacionConMockError()])(
    "otro error de crypto (%o) → interno",
    (e) => expect(clasificarFallo(e)).toBe("interno"),
  );

  it("lo demás se clasifica como antes", () => {
    expect(clasificarFallo(new ErrorCredencial())).toBe("credencial");
    expect(clasificarFallo(new ErrorTransitorio())).toBe("transitorio");
    expect(clasificarFallo(new PersistenciaCredencialError())).toBe("transitorio");
    expect(clasificarFallo(new Error("x"))).toBe("transitorio");
    expect(clasificarFallo(undefined)).toBe("transitorio");
  });
});

// Spec 060a (R-9): el rango tiene motivo propio (`rango_no_soportado`) y no se reintenta.
describe("clasificarFallo · comprobantes por rango (060a)", () => {
  it("`rango_no_soportado` del lector → rango", () => {
    expect(clasificarFallo(new ErrorDatosSire("rango_no_soportado"))).toBe("rango");
  });

  it.each(["respuesta_ajena", "fila_invalida", "columna_no_soportada", "ticket_con_errores", "sin_datos"] as const)(
    "el resto (%s) sigue siendo datos",
    (detalle) => expect(clasificarFallo(new ErrorDatosSire(detalle))).toBe("datos"),
  );
});
