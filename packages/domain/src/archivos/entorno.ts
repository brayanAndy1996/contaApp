// D2 (spec 012b): el formato provisional solo se genera fuera de producción. Única función para backend y
// worker: ninguno toma `permitirProvisional` de la petición.
// 043 (R-9): falla cerrado. Sin `NODE_ENV` (ausente o vacío) se comporta como producción: dev (`pnpm dev`), las
// pruebas (vitest fija `test`) y los E2E (la pila fija `development` en backend y worker) lo fijan siempre.
export function permiteProvisional(nodeEnv: string | undefined): boolean {
  return nodeEnv !== undefined && nodeEnv !== "" && nodeEnv !== "production";
}
