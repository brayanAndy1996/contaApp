import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Archivo local de la prueba de contrato (lo escribe el usuario a mano). Está ignorado por git (`.env.*` en .gitignore)
// y solo se lee en `--mode contrato`. Las variables ya definidas en la sesión tienen prioridad.
export const ARCHIVO_CONTRATO = fileURLToPath(new URL("./.env.contrato", import.meta.url));

// Patrón de la prueba de contrato contra SOL real (045, plan): nunca corre en `test` ni en `test:int`.
export const patronContrato = "**/*.contrato.spec.ts";

// `vitest run`: pruebas *.spec.ts (unitarias y contra el SOL falso). `vitest run --mode int` (script test:int):
// solo *.int.spec.ts, en un hilo, con ../../.env y luego ./.env si existen.
// `vitest run --mode contrato` (script test:contrato): solo *.contrato.spec.ts y solo con SOL_CONTRATO=1; sin esa
// variable no corre ninguna prueba. Lee solo `packages/sunat-sol/.env.contrato` (ignorado por git), nunca el .env general.
export function filtrosDeModo(mode: string, env: Record<string, string | undefined>) {
  if (mode === "int") {
    return {
      include: ["src/**/*.int.spec.ts"],
      exclude: ["**/node_modules/**", patronContrato],
    };
  }
  if (mode === "contrato") {
    return {
      include: env.SOL_CONTRATO === "1" ? ["src/**/*.contrato.spec.ts"] : [],
      exclude: ["**/node_modules/**"],
    };
  }
  return {
    include: ["src/**/*.spec.ts"],
    exclude: ["**/node_modules/**", "**/*.int.spec.ts", patronContrato],
  };
}

export default defineConfig(({ mode }) => {
  const integracion = mode === "int";
  if (mode === "contrato" && existsSync(ARCHIVO_CONTRATO)) process.loadEnvFile(ARCHIVO_CONTRATO);
  if (integracion) {
    for (const archivo of ["../../.env", "./.env"]) {
      if (existsSync(archivo)) process.loadEnvFile(archivo);
    }
  }
  return {
    test: {
      reporters: ["dot"],
      ...filtrosDeModo(mode, process.env),
      fileParallelism: !integracion,
      testTimeout: 30_000,
    },
  };
});
