// 045 · T8 (adversario) · CA-7 en el arranque del worker: con `SOL_PORTAL=playwright` y un `DEBUG` que enciende los logs de
// Playwright por comodín (`*`, `pw*`…), el worker debe negarse a arrancar. Con esos valores `pw:api` imprime `fill("<clave>")`
// y `pw:protocol` imprime `Input.insertText {"text":"<clave>"}` (comprobado contra el SOL falso). Nunca se lanza Chromium:
// el pool es perezoso y aquí solo se construyen los adaptadores.
import { afterEach, describe, expect, it } from "vitest";
import {
  ConfiguracionAdaptadoresError,
  crearAdaptadores,
} from "./adaptadores.module.js";

const logger = { warn: (): void => undefined };

describe("adv · worker · DEBUG de Playwright por comodín (CA-7)", () => {
  const previo = process.env.DEBUG;
  afterEach(() => {
    if (previo === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = previo;
  });

  it.each(["*", "pw*", "app:*,*"])(
    "DEBUG=%s con SOL_PORTAL=playwright: el arranque falla nombrando SOL_PORTAL",
    (valor) => {
      process.env.DEBUG = valor;
      let error: unknown;
      try {
        const a = crearAdaptadores({ SOL_PORTAL: "playwright" }, logger);
        void a.pool?.cerrar();
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
      expect((error as ConfiguracionAdaptadoresError).variable).toBe("SOL_PORTAL");
    },
  );

  it("DEBUG=pw:api (sin comodín) sí lo detiene (regresión)", () => {
    process.env.DEBUG = "pw:api";
    expect(() => crearAdaptadores({ SOL_PORTAL: "playwright" }, logger)).toThrow(
      ConfiguracionAdaptadoresError,
    );
  });
});
