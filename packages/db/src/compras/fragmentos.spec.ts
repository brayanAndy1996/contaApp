import { conAlgoVisible } from "@contapp/shared";
import { describe, expect, it } from "vitest";
import { CARACTER_VISIBLE } from "./fragmentos.js";

// H-058-5: PostgreSQL y `conAlgoVisible` llaman «visible» a lo mismo. El U+0000 no puede estar en un `text`, y los sustitutos sueltos tampoco.
describe("CARACTER_VISIBLE", () => {
  it("coincide con conAlgoVisible en todos los caracteres de Unicode", () => {
    const deJs = new RegExp(CARACTER_VISIBLE.replace(/\\U0*([0-9A-F]+)/g, "\\u{$1}"), "u");
    const distintos: string[] = [];
    for (let c = 1; c <= 0x10ffff; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const x = String.fromCodePoint(c);
      if (deJs.test(x) !== conAlgoVisible(x)) distintos.push(c.toString(16));
    }
    expect(distintos).toEqual([]);
  });
});
