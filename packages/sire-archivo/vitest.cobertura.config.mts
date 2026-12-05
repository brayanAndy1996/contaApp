import { defineConfig } from "vitest/config";

// Cobertura del lector del archivo del SIRE (041 T19, movido aquí en 044 T1): mide src/ con las mismas pruebas que
// vitest.config.mts. Mismo umbral que tenía en sunat (src/http/): 90 % agregado en sentencias y ramas.
export default defineConfig({
  test: {
    include: ["src/**/*.spec.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "**/*.spec.ts",
        "**/*.adv.spec.ts",
        // Soporte de pruebas (ZIP y TXT de prueba): no es producción.
        "src/pruebas/**",
        // Lo que ya no se medía en sunat (src/http/): barril, tipos y la cadena de errores, cubierta por las pruebas de sunat.
        "src/index.ts",
        "src/filas.ts",
        "src/errores.ts",
      ],
      reporter: ["text", "json-summary"],
      thresholds: {
        statements: 90,
        branches: 90,
      },
    },
  },
});
