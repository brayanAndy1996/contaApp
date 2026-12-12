// 046 · T11 r2 · forma canónica del `codMensaje` (R2-H1) y regla única del leído en la sesión (R2-H2). Puras.
import { describe, expect, it } from "vitest";
import { canonizarCodigo, esCodigoCanonico } from "./buzon/json.js";
import { decidirLeido } from "./buzon/leido.js";

describe("codMensaje canónico", () => {
  it("los ceros a la izquierda no cambian el mensaje", () => {
    expect(["7000099", "07000099", "007000099"].map(canonizarCodigo)).toEqual(["7000099", "7000099", "7000099"]);
    expect(canonizarCodigo("000")).toBe("0");
    expect(esCodigoCanonico("7000099")).toBe(true);
  });

  it("lo que no tiene forma de código, o no es canónico al entrar, se rechaza", () => {
    for (const x of [" 7000099", "7000099 ", "+7000099", "", "1".repeat(21)]) expect(canonizarCodigo(x)).toBeNull();
    // T13: un número solo vale si es entero positivo seguro.
    for (const x of [0, -7000099, 7000099.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, true, null]) expect(canonizarCodigo(x)).toBeNull();
    expect(esCodigoCanonico("07000099")).toBe(false);
    expect(esCodigoCanonico(7000099)).toBe(false); // lo que entra desde fuera (abrir, cursor) es texto
  });

  it("T13 · SOL real manda codMensaje como número: se canoniza igual que su texto (misma regla H2)", () => {
    expect([7000099, "7000099", "07000099"].map(canonizarCodigo)).toEqual(["7000099", "7000099", "7000099"]);
  });
});

describe("decidirLeido", () => {
  it("una sola aparición leída: leído", () => {
    expect(decidirLeido(undefined, { leido: true, tipoMsj: 1, pagina: 2 })).toEqual({ leido: true, tipoMsj: 1, pagina: 2, contradictorio: false });
  });

  it("leído y luego no leído, u otra bandeja: no leído para siempre", () => {
    const a = decidirLeido(undefined, { leido: true, tipoMsj: 1, pagina: 1 });
    const b = decidirLeido(a, { leido: false, tipoMsj: 1, pagina: 2 });
    expect(b).toMatchObject({ leido: false, contradictorio: true });
    expect(decidirLeido(b, { leido: true, tipoMsj: 1, pagina: 3 }).leido).toBe(false);
    expect(decidirLeido(a, { leido: true, tipoMsj: 2, pagina: 1 })).toMatchObject({ leido: false, contradictorio: true, pagina: 1 });
  });
});
