// Patrones de los formatos oficiales (043, plan Apéndice A «Patrones»). Sin banderas `g` ni `y`; ninguno
// acepta el separador `|`. Los montos están en montos-oficial.ts (dependen de `negativo`).
export const PER = /^[0-9]{4}(0[1-9]|1[0-2])$/;
export const FEC = /^(0[1-9]|[12][0-9]|3[01])\/(0[1-9]|1[0-2])\/[0-9]{4}$/;
export const TCP = /^[0-9]{2}$/;
export const SER = /^[0-9A-Za-z]{1,20}$/;
export const NUM = /^[0-9A-Za-z-]{1,20}$/;
export const TDOC = /^[01467A-F]$/;
export const NDOC = /^[0-9A-Za-z]{1,15}$/;
export const TC = /^[0-9]\.[0-9]{3}$/;
export const MONEDA = /^(PEN|USD)$/;
export const ANIO = /^[0-9]{4}$/;
export const ADU = /^[0-9]{3}$/;
export const CAR = /^[0-9A-Z]{27}$/;
