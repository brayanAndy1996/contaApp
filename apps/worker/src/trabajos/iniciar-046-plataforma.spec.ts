// 046 · O-2: DISPLAY solo se exige en Linux (Xvfb en el servidor); Windows y macOS tienen pantalla propia.
import { describe, expect, it } from "vitest";
import { verificarPantallaSol } from "./iniciar.js";

const SOL = new Set(["sol"]);
const ENV = { SOL_PORTAL: "playwright" };

describe("verificarPantallaSol según la plataforma", () => {
  it("Windows y macOS no exigen DISPLAY", () => {
    expect(() => verificarPantallaSol(SOL, ENV, "win32")).not.toThrow();
    expect(() => verificarPantallaSol(SOL, ENV, "darwin")).not.toThrow();
  });

  it("Linux sin DISPLAY falla al arrancar nombrando la variable", () => {
    expect(() => verificarPantallaSol(SOL, ENV, "linux")).toThrow(/DISPLAY/);
    expect(() => verificarPantallaSol(SOL, { ...ENV, DISPLAY: ":99" }, "linux")).not.toThrow();
  });
});
