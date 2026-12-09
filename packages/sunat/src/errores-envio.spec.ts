import { describe, expect, it } from "vitest";
import {
  ErrorDatos,
  ErrorEnvioIncierto,
  ErrorEnvioRechazado,
  ErrorTransitorio,
  MAX_COD_RECHAZO,
  MAX_ERRORES_RECHAZO,
  MAX_MENSAJE_RECHAZO,
  clasificarError,
  esEnvioEnCurso,
  quitarControlesSunat,
  recortarTextoSunat,
} from "./errores.js";

// Spec 032 (T20c): ramas de los errores de la escritura al SIRE. `esEnvioEnCurso`/`clasificarError` (D-29: el CA409 de la BD es un
// conflicto de datos permanente, no un corte de SUNAT), el recorte de texto sin partir pares sustitutos y el saneado de un rechazo
// 422 (R-8) con entradas hostiles.

const CONFLICTO = { code: "CA409", message: "envio_sire: envio_en_curso (envio 123)" };

describe("esEnvioEnCurso y clasificarError (D-29)", () => {
  it("el CA409 `envio_sire: envio_en_curso` de la BD es un conflicto de datos, no transitorio", () => {
    expect(esEnvioEnCurso(CONFLICTO)).toBe(true);
    expect(clasificarError(CONFLICTO)).toEqual({ clase: "datos", motivo: "datos_invalidos" });
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["un texto", "envio_sire: envio_en_curso"],
    ["un número", 409],
    ["otro código", { code: "CA422", message: "envio_sire: envio_en_curso" }],
    ["sin código", { message: "envio_sire: envio_en_curso" }],
    ["mensaje que no es texto", { code: "CA409", message: 7 }],
    ["otro motivo del mismo código", { code: "CA409", message: "envio_sire: transicion_invalida" }],
    ["motivo que no empieza el mensaje", { code: "CA409", message: "x envio_sire: envio_en_curso" }],
  ])("%s no es `envio_en_curso`: sigue siendo transitorio", (_n, valor) => {
    expect(esEnvioEnCurso(valor)).toBe(false);
    expect(clasificarError(valor)).toEqual({ clase: "transitorio", motivo: "sunat_no_responde" });
  });
});

describe("recortarTextoSunat", () => {
  it("un texto que cabe queda igual y uno largo se corta al tope", () => {
    expect(recortarTextoSunat("abc", 3)).toBe("abc");
    expect(recortarTextoSunat("abcdef", 4)).toBe("abcd");
  });

  it("no deja medio par sustituto al final", () => {
    const texto = "ab\u{1F600}cd"; // el emoji ocupa dos unidades UTF-16 (posiciones 2 y 3)
    expect(recortarTextoSunat(texto, 3)).toBe("ab");
    expect(recortarTextoSunat(texto, 4)).toBe("ab\u{1F600}");
  });
});

describe("quitarControlesSunat", () => {
  it("cambia por un espacio los controles C0/C1, los separadores de línea y las marcas de dirección", () => {
    expect(quitarControlesSunat("a\u0000b\nc\u0085d e‮f​g")).toBe("a b c d e f g");
  });
});

describe("ErrorEnvioRechazado · saneado de la lista (R-8)", () => {
  it("es un ErrorDatos de mensaje fijo y la lista queda congelada", () => {
    const e = new ErrorEnvioRechazado([{ cod: "1024", mensaje: "previamente enviado" }]);
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e.message).toBe("SUNAT rechazó el envío");
    expect(e.errores).toEqual([{ cod: "1024", mensaje: "previamente enviado" }]);
    expect(Object.isFrozen(e.errores)).toBe(true);
    expect(Object.isFrozen(e.errores[0])).toBe(true);
  });

  it("sin argumentos, o con algo que no es un arreglo, la lista queda vacía (sigue siendo un rechazo)", () => {
    expect(new ErrorEnvioRechazado().errores).toEqual([]);
    expect(new ErrorEnvioRechazado("no es lista" as unknown as unknown[]).errores).toEqual([]);
    expect(new ErrorEnvioRechazado({ cod: "1" } as unknown as unknown[]).errores).toEqual([]);
  });

  it("descarta lo que no es objeto y las entradas sin `cod` legible; un `cod` numérico finito se convierte en texto", () => {
    const e = new ErrorEnvioRechazado([
      null,
      "texto",
      7,
      {},
      { cod: undefined, mensaje: "sin cod" },
      { cod: true, mensaje: "cod booleano" },
      { cod: Number.NaN, mensaje: "cod NaN" },
      { cod: Number.POSITIVE_INFINITY, mensaje: "cod infinito" },
      { cod: "", mensaje: "cod vacío" },
      { cod: "\u0000\u0000", mensaje: "solo controles (queda como espacios y se recorta a vacío)" },
      { cod: 1136, mensaje: "cod numérico" },
    ]);
    expect(e.errores).toEqual([{ cod: "1136", mensaje: "cod numérico" }]);
  });

  it("un `mensaje` que no es texto ni número finito queda vacío; el `cod` y el mensaje se recortan a sus topes", () => {
    const e = new ErrorEnvioRechazado([
      { cod: "A", mensaje: { dentro: "objeto" } },
      { cod: "B", mensaje: Number.NaN },
      { cod: "C", mensaje: 42 },
      { cod: "X".repeat(MAX_COD_RECHAZO + 5), mensaje: "Y".repeat(MAX_MENSAJE_RECHAZO + 50) },
    ]);
    expect(e.errores.slice(0, 3)).toEqual([
      { cod: "A", mensaje: "" },
      { cod: "B", mensaje: "" },
      { cod: "C", mensaje: "42" },
    ]);
    expect(e.errores[3]!.cod).toHaveLength(MAX_COD_RECHAZO);
    expect(e.errores[3]!.mensaje).toHaveLength(MAX_MENSAJE_RECHAZO);
  });

  it("conserva como mucho MAX_ERRORES_RECHAZO entradas", () => {
    const muchos = Array.from({ length: MAX_ERRORES_RECHAZO + 30 }, (_v, i) => ({ cod: String(i + 1), mensaje: `m${i}` }));
    const e = new ErrorEnvioRechazado(muchos);
    expect(e.errores).toHaveLength(MAX_ERRORES_RECHAZO);
    expect(e.errores[MAX_ERRORES_RECHAZO - 1]!.cod).toBe(String(MAX_ERRORES_RECHAZO));
  });

  it("sustituye los textos a ocultar (el token) por [oculto] en el `cod` y el mensaje; un texto a ocultar vacío no hace nada", () => {
    const token = "TOKEN-SECRETO-123";
    const e = new ErrorEnvioRechazado(
      [{ cod: "10", mensaje: `Bearer ${token} inválido; reintente con ${token}\u0007` }],
      ["", token],
    );
    expect(e.errores).toEqual([{ cod: "10", mensaje: "Bearer [oculto] inválido; reintente con [oculto]" }]);
    expect(JSON.stringify(e.errores)).not.toContain(token);
  });
});

describe("ErrorEnvioIncierto", () => {
  it("es transitorio para `clasificarError` pero de mensaje fijo y sin la causa", () => {
    const e = new ErrorEnvioIncierto(new Error("CANARIO-CAUSA"));
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(e.message).toBe("No se sabe si SUNAT recibió el envío");
    expect(String(e)).not.toContain("CANARIO-CAUSA");
    expect(clasificarError(e)).toEqual({ clase: "transitorio", motivo: "sunat_no_responde" });
  });
});
