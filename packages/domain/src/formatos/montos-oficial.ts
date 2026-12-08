// Montos de los formatos oficiales (043 CA-3, R-2, D-3). Siempre desde el texto canónico de `Money`
// (`toFixed(2)`: 2 decimales, sin miles ni exponente, nunca `-0.00`); el negativo se compone según el
// parámetro `negativo` del formato. El tope de 12 enteros lo garantiza `Money` y lo verifica el patrón.
import type { Money } from "../dinero/index";
import type { FormaNegativo } from "./tipos";

/** Patrón MON del Apéndice A con el negativo pegado (`-12.34`), el valor inicial de R-2. */
export const PATRON_MONTO_PEGADO = /^(?!-0\.00$)-?[0-9]{1,12}\.[0-9]{2}$/;

/** Patrón MON con el negativo separado por un espacio (`- 12.34`). */
export const PATRON_MONTO_CON_ESPACIO = /^(?!- 0\.00$)(- )?[0-9]{1,12}\.[0-9]{2}$/;

/** Largo máximo de un monto oficial: signo, espacio, 12 enteros, punto y 2 decimales. */
export const LARGO_MONTO_OFICIAL = 17;

/** Patrón del monto según la forma del negativo (copia nueva en cada llamada). */
export function patronMonto(negativo: FormaNegativo): RegExp {
  const p = negativo === "con-espacio" ? PATRON_MONTO_CON_ESPACIO : PATRON_MONTO_PEGADO;
  return new RegExp(p.source, p.flags);
}

/** Texto del monto: el canónico de `Money` con el negativo en la forma pedida. */
export function montoOficial(m: Money, negativo: FormaNegativo): string {
  const texto = m.toString();
  if (negativo === "con-espacio" && texto.startsWith("-")) return `- ${texto.slice(1)}`;
  return texto;
}
