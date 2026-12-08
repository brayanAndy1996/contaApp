// D2 (spec 012b): el formato provisional solo se genera fuera de producción. Única función para backend y
// worker: ninguno toma `permitirProvisional` de la petición.
// 043 (R-9): falla cerrado. Solo `development` o `test` exactos lo permiten; sin `NODE_ENV` se comporta como producción: dev (`pnpm dev`), las
// pruebas (vitest fija `test`) y los E2E (la pila fija `development` en backend y worker) lo fijan siempre.
// H-043-R2-2: lista permitida exacta; cualquier otro valor (« production », «PRODUCTION», «prod», espacios) es producción.
const ENTORNOS_PROVISIONAL: ReadonlySet<string> = new Set(["development", "test"]);

export function permiteProvisional(nodeEnv: string | undefined): boolean {
  return nodeEnv !== undefined && ENTORNOS_PROVISIONAL.has(nodeEnv);
}
