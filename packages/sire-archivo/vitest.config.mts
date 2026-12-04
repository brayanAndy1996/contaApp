import { defineConfig } from "vitest/config";

// Unitarias de @contapp/sire-archivo (lector del archivo del SIRE): sin BD, sin Redis y sin red.
// Tiempos de 30 s como en sunat: con la carga de `turbo run test` las pruebas de bombas ZIP superan los 5 s por defecto.
export default defineConfig({
  test: {
    reporters: ["dot"],
    include: ["src/**/*.spec.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
