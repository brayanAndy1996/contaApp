// Fecha AAAA-MM-DD de calendario (plan 012; módulo propio desde 043 para que formatos/valores la use sin
// depender de estructura). Solo texto, sin `number` ni `Date`.
/** El año 0000 no existe en el calendario gregoriano (H-012-3). */
const FECHA = /^(?!0000)([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
/** Número de dos cifras múltiplo de 4 (00, 04, …, 96). */
const MULTIPLO_DE_4 = /^([02468][048]|[13579][26])$/;
const ULTIMO_DIA: Readonly<Record<string, string>> = Object.freeze({
  "01": "31",
  "02": "28",
  "03": "31",
  "04": "30",
  "05": "31",
  "06": "30",
  "07": "31",
  "08": "31",
  "09": "30",
  "10": "31",
  "11": "30",
  "12": "31",
});

/** Gregoriano: múltiplo de 4, salvo los siglos que no son múltiplo de 400. Solo texto, sin `number`. */
function esBisiesto(anio: string): boolean {
  const decenas = anio.slice(2);
  return decenas === "00" ? MULTIPLO_DE_4.test(anio.slice(0, 2)) : MULTIPLO_DE_4.test(decenas);
}

/** `true` si `fecha` es AAAA-MM-DD (dígitos ASCII) y el día existe en ese mes. */
export function esFechaValida(fecha: string): boolean {
  const m = FECHA.exec(fecha);
  if (m === null) return false;
  const [, anio, mes, dia] = m as unknown as [string, string, string, string];
  const ultimo = mes === "02" && esBisiesto(anio) ? "29" : (ULTIMO_DIA[mes] as string);
  return dia <= ultimo;
}
