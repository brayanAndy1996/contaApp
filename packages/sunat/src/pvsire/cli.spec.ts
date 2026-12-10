// Spec 043 (T12b): el punto de entrada `pvsire:sintetico`. Imprime ruta y SHA-256 de cada ZIP; un error del script sale por stderr
// con su código y `exitCode` 1, sin RUC; cualquier otro error se propaga. El generador se reemplaza: aquí solo se prueba el cli.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generar = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("./generar-sintetico.js", async (original) => ({
  ...(await original<typeof import("./generar-sintetico.js")>()),
  generarSintetico: (...a: unknown[]) => generar.fn(...a),
}));

const RUC = "20700000002";
let argv: string[];
let log: ReturnType<typeof vi.spyOn>;
let err: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  argv = process.argv;
  process.exitCode = undefined;
  vi.resetModules();
  generar.fn.mockReset();
  log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  err = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const correr = (args: string[]): Promise<unknown> => {
  process.argv = ["node", "cli.js", ...args];
  return import("./cli.js");
};

describe("pvsire:sintetico (cli)", () => {
  it("imprime carpeta, ruta, SHA-256 y líneas de cada ZIP, sin el RUC", async () => {
    generar.fn.mockReturnValue([{ carpeta: "rce", ruta: "/tmp/x/a.zip", sha256: "ab".repeat(32), lineas: 3 }]);
    await correr(["--ruc", RUC, "--periodo", "202610", "--salida", "/tmp/x"]);
    expect(generar.fn).toHaveBeenCalledWith({ ruc: RUC, periodo: "202610", salida: "/tmp/x" });
    expect(log).toHaveBeenCalledTimes(1);
    const salida = String(log.mock.calls[0]?.[0]);
    expect(salida).toContain("/tmp/x/a.zip");
    expect(salida).toContain(`sha256 ${"ab".repeat(32)}  (3 líneas)`);
    expect(salida).not.toContain(RUC);
    expect(process.exitCode).toBeUndefined();
  });

  it("argumentos inválidos: código por stderr y exitCode 1, sin generar", async () => {
    await correr(["--ruc", RUC]);
    expect(generar.fn).not.toHaveBeenCalled();
    expect(String(err.mock.calls[0]?.[0])).toMatch(/^ARGUMENTOS: /);
    expect(process.exitCode).toBe(1);
  });

  it("un error que no es del script se propaga", async () => {
    generar.fn.mockImplementation(() => {
      throw new Error("disco lleno");
    });
    await expect(correr(["--ruc", RUC, "--periodo", "202610"])).rejects.toThrow("disco lleno");
    expect(err).not.toHaveBeenCalled();
  });
});
