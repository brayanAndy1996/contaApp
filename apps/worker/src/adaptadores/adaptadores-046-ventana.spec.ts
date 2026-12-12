// Spec 046 · T4 (O-4 de 045, CA-13): el cableado de `SOL_NAVEGADOR` llega a `chromium.launch`. Se espía el `chromium.launch` del mismo `playwright` que carga
// `@contapp/sunat-sol` (el worker no lo depende: se resuelve desde ese paquete) con un espía que rechaza, así nunca se abre un navegador: lo que se
// comprueba es el argumento `headless` con que el pool real, creado por `crearAdaptadores`, lanza Chromium la primera vez que se usa.
// `con_ventana` (por omisión) = `headless: false`; `sin_ventana` = `true`.
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearAdaptadores } from "./adaptadores.module.js";

const desdeSunatSol = createRequire(createRequire(import.meta.url).resolve("@contapp/sunat-sol/package.json"));
const { chromium } = desdeSunatSol("playwright") as { chromium: { launch: (op?: unknown) => Promise<unknown> } };
let launch: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  launch = vi.spyOn(chromium, "launch").mockRejectedValue(new Error("la prueba no abre Chromium") as never);
});
afterEach(() => vi.restoreAllMocks());

async function primerLanzamiento(env: Record<string, string>): Promise<unknown> {
  const a = crearAdaptadores({ SOL_PORTAL: "playwright", ...env }, { warn: () => undefined }) as unknown as {
    pool: { conContexto(fn: () => Promise<void>): Promise<void>; cerrar(): Promise<void> };
  };
  expect(launch, "crear los adaptadores no lanza el navegador").not.toHaveBeenCalled();
  await a.pool.conContexto(async () => undefined).catch(() => undefined); // el lanzamiento falla a propósito
  await a.pool.cerrar();
  expect(launch).toHaveBeenCalledTimes(1);
  return (launch.mock.calls[0] as unknown[])[0];
}

describe("046 · O-4 · SOL_NAVEGADOR llega a chromium.launch", () => {
  it.each([
    ["ausente", {}],
    ["con_ventana", { SOL_NAVEGADOR: "con_ventana" }],
    ["vacío", { SOL_NAVEGADOR: "" }],
  ])("%s: headless false (con ventana)", async (_n, env) => {
    expect(await primerLanzamiento(env)).toMatchObject({ headless: false });
  });

  it("sin_ventana: headless true", async () => {
    expect(await primerLanzamiento({ SOL_NAVEGADOR: "sin_ventana" })).toMatchObject({ headless: true });
  });
});
