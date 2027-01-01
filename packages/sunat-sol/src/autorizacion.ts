// 075 (D-1, D-2; T14-4) · Lectura de la autorización `lecturaCompleta` de una llamada al buzón (adaptador y puerta P-2).

/**
 * La autorización de lectura completa solo vale como propiedad PROPIA de las opciones de esa llamada y con el booleano `true`:
 * ni `"true"` ni `1`, ni una heredada del prototipo (contaminado por otra dependencia). Nunca lanza.
 */
export function lecturaCompletaPropia(opciones: unknown): boolean {
  if (typeof opciones !== "object" || opciones === null) return false;
  try {
    // Solo una propiedad PROPIA de datos: un accessor (getter) no autoriza ni se ejecuta. Un Proxy o un getter hostil que
    // lanzan dan `false` (T14 r2).
    const d = Object.getOwnPropertyDescriptor(opciones, "lecturaCompleta");
    return d !== undefined && Object.hasOwn(d, "value") && d.value === true;
  } catch {
    return false;
  }
}
