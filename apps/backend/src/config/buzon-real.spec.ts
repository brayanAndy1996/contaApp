import { describe, expect, it } from "vitest";
import { soloAbrirLeidosEnSunat } from "./buzon-real.js";

describe("046 · soloAbrirLeidosEnSunat", () => {
  it("solo con SOL_PORTAL=playwright exacto", () => {
    expect(soloAbrirLeidosEnSunat({ SOL_PORTAL: "playwright" })).toBe(true);
    expect(soloAbrirLeidosEnSunat({ SOL_PORTAL: "mock" })).toBe(false);
    expect(soloAbrirLeidosEnSunat({})).toBe(false);
    expect(soloAbrirLeidosEnSunat({ SOL_PORTAL: "Playwright" })).toBe(false);
  });
});
