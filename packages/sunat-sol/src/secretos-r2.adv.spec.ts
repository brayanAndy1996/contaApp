// 045 · T8 ronda 2 (adversario) · Secretos (CA-7) tras T9 (H6). Playwright no lee solo `DEBUG` y `PWDEBUG`: su
// `getFromENV` también acepta `npm_config_pwdebug` y `npm_package_config_pwdebug` (los que pnpm/npm exportan desde `.npmrc`
// o `package.json#config`). Y la librería `debug` empaquetada solo entiende `*` como comodín.
import { afterEach, describe, expect, it } from "vitest";
import { ErrorConfiguracionSol } from "./errores.js";
import { debugEnciendePlaywright, exigirSinDebugPlaywright } from "./navegador.js";

const VARIABLES = ["DEBUG", "PWDEBUG", "npm_config_pwdebug", "npm_package_config_pwdebug"] as const;
const antes = Object.fromEntries(VARIABLES.map((v) => [v, process.env[v]]));
afterEach(() => {
  for (const v of VARIABLES) {
    if (antes[v] === undefined) delete process.env[v];
    else process.env[v] = antes[v];
  }
});

describe("adv r2 · H6: modos de depuración de Playwright por otras variables", () => {
  it.each(["npm_config_pwdebug", "npm_package_config_pwdebug"])("%s=console (Playwright lo lee como PWDEBUG) hace fallar el arranque", (v) => {
    for (const x of VARIABLES) delete process.env[x];
    process.env[v] = "console";
    expect(() => exigirSinDebugPlaywright()).toThrow(ErrorConfiguracionSol);
  });

  it.each(["x,\u00a0pw:api", "pw:*,-pw:browser", "*:api", "-x,*"])("DEBUG=%j enciende pw:* y se detecta", (d) => {
    expect(debugEnciendePlaywright(d)).toBe(true);
  });
});
