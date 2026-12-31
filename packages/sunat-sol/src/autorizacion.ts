// 075 (D-1, D-2; T14-4) · Lectura de la autorización `lecturaCompleta` de una llamada al buzón (adaptador y puerta P-2).

/**
 * La autorización de lectura completa solo vale como propiedad PROPIA de las opciones de esa llamada y con el booleano `true`:
 * ni `"true"` ni `1`, ni una heredada del prototipo (contaminado por otra dependencia). Nunca lanza.
 */
export function lecturaCompletaPropia(opciones: unknown): boolean {
  if (typeof opciones !== "object" || opciones === null) return false;
  if (!Object.hasOwn(opciones, "lecturaCompleta")) return false;
  return (opciones as { lecturaCompleta?: unknown }).lecturaCompleta === true;
}
