// CAR del RCE (043 R-6, D-5): Tabla 7 del Anexo 1 de la RS 040-2022 (plan, Apéndice A.3).
// CAR = E(11) + T(2) + S(4) + N(10) = 27 caracteres. Texto puro, sin IO.
import type { Entero } from "../texto/entero";

/** Tipos en los que el emisor del CAR es el importador, usuario o retenedor: el declarante. */
const TIPOS_EMISOR_DECLARANTE: ReadonlySet<string> = new Set(["46", "50", "51", "52", "53", "54"]);

/** Los `n` caracteres de la derecha o, si faltan, ceros a la izquierda hasta `n` (vacío → n ceros). */
function ajustar(texto: string, n: Entero): string {
  return texto.length >= n ? texto.slice(texto.length - n) : texto.padStart(n, "0");
}

/**
 * CAR armado por la Tabla 7. `documento` es el del emisor: en los tipos 46 y 50 a 54 quien llama pasa el
 * RUC del declarante. Las letras se conservan tal cual (la prevalidación exige `^[0-9A-Z]{27}$`).
 */
export function armarCar(documento: string, tipo: string, serie: string, numero: string): string {
  return ajustar(documento, 11) + ajustar(tipo, 2) + ajustar(serie, 4) + ajustar(numero, 10);
}

/** Documento del emisor del CAR: el del proveedor o, en 46 y 50 a 54, el RUC del declarante. */
export function emisorCar(tipo: string, documentoProveedor: string, rucDeclarante: string): string {
  return TIPOS_EMISOR_DECLARANTE.has(tipo) ? rucDeclarante : documentoProveedor;
}
