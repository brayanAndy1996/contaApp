// Spec 046 (CA-11): número de documento de un asunto del buzón (p. ej. «Resolución de Multa N° 0123-2026»).
//
// La misma regla está en SQL (`interno.buzon_numero_documento`, migración 0102, que rellena las filas existentes) y
// ambas se prueban con la tabla común `numero-documento.casos.ts`: si cambia una, cambia la otra.
//
// Regla: se busca el primer marcador (N°, Nº, N.°, Nro, Nro., número/numero; sin distinguir mayúsculas ni tildes)
// seguido, tras cero o más espacios, de un dígito. La corrida de dígitos y guiones que empieza ahí es el candidato:
// se quitan los guiones finales y debe quedar de 6 a 30 caracteres; si no, no hay número (no se recorta ni se
// busca en otros marcadores). Un número sin marcador no cuenta (RUC, fechas, códigos). Recorrido lineal, sin regex.

const LARGO_MIN = 6;
const LARGO_MAX = 30;

const esDigito = (c: string | undefined): boolean =>
  c !== undefined && c >= "0" && c <= "9";
const esEspacio = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\r" || c === "\n";
const esOrdinal = (c: string | undefined): boolean => c === "°" || c === "º";

/** Índice justo después del marcador que empieza en `i` (una «n» minúscula), o -1 si ahí no hay marcador. */
function finDeMarcador(s: string, i: number): number {
  let j = i + 1;
  if (s[j] === ".") return esOrdinal(s[j + 1]) ? j + 2 : -1;
  if (esOrdinal(s[j])) return j + 1;
  if (s.startsWith("ro", j)) {
    j += 2;
    return s[j] === "." ? j + 1 : j;
  }
  if (s.startsWith("úmero", j) || s.startsWith("umero", j)) return j + 5;
  return -1;
}

/** Número de documento del asunto («N° 0123-2026» → «0123-2026»), o `null` si no hay uno reconocible. */
export function extraerNumeroDocumento(asunto: string): string | null {
  const s = asunto.toLowerCase();
  for (let i = s.indexOf("n"); i !== -1; i = s.indexOf("n", i + 1)) {
    let j = finDeMarcador(s, i);
    if (j === -1) continue;
    while (esEspacio(s[j])) j++;
    if (!esDigito(s[j])) continue;
    let fin = j;
    while (esDigito(s[fin]) || s[fin] === "-") fin++;
    while (s[fin - 1] === "-") fin--;
    const largo = fin - j;
    return largo >= LARGO_MIN && largo <= LARGO_MAX ? s.slice(j, fin) : null;
  }
  return null;
}
