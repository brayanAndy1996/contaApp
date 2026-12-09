// Spec 046, T3 (CA-11): tabla de asuntos y su número de documento, común a las dos implementaciones de la misma regla:
//   - `numero-documento.spec.ts` (TypeScript: `extraerNumeroDocumento`),
//   - `tests/aislamiento/buzon-numero-documento.spec.ts` (SQL: `interno.buzon_numero_documento`, que usa la migración 0100 para rellenar).
// Una sola tabla: si cambia la regla, cambian las dos a la vez. Sin datos reales.

/** [descripción, asunto, número esperado]. */
export const CON_NUMERO: ReadonlyArray<readonly [string, string, string]> = [
  ["N° con dígitos", "Notificación de Cobranza N° 0230070123456", "0230070123456"],
  ["Nº (indicador ordinal)", "Resolución de Multa Nº 0123-2026", "0123-2026"],
  ["N.°", "Resolución N.° 0123-2026", "0123-2026"],
  ["Nro. con punto", "Requerimiento Nro. 0222025000123", "0222025000123"],
  ["NRO sin punto, mayúsculas", "Requerimiento NRO 0222025000123", "0222025000123"],
  ["número", "Carta número 998877", "998877"],
  ["NÚMERO con tilde y mayúsculas", "CARTA NÚMERO 998877", "998877"],
  ["numero sin tilde", "carta numero 998877", "998877"],
  ["marcador en minúsculas", "aviso n° 123456", "123456"],
  ["varios espacios tras el marcador", "Aviso N°      123456", "123456"],
  ["sin espacio tras el marcador", "Aviso N°123456", "123456"],
  ["la primera de varias coincidencias", "Resolución N° 111111 y N° 222222", "111111"],
  [
    "ruido antes y después; los otros números no cuentan",
    "RE: Aviso - Resolución de Multa N° 0123-2026 (urgente) ref 987654321",
    "0123-2026",
  ],
  ["guion final antes de letras", "Resolución N° 0123-2026-SUNAT", "0123-2026"],
  ["guion final suelto", "Aviso N° 123456-", "123456"],
  ["guiones en el medio", "Orden de pago N° 123-456-789", "123-456-789"],
  ["6 caracteres, el mínimo", "Aviso N° 123456", "123456"],
  ["6 caracteres con guion", "Aviso N° 123-45", "123-45"],
  ["30 caracteres, el máximo", `Aviso N° ${"1234567890".repeat(3)}`, "1234567890".repeat(3)],
  ["asunto de solo el marcador y el número", "N° 123456", "123456"],
];

/** [descripción, asunto]: no hay número de documento. */
export const SIN_NUMERO: ReadonlyArray<readonly [string, string]> = [
  ["vacío", ""],
  ["solo espacios", "     "],
  ["sin ningún número", "Notificación de Resolución de Cobranza"],
  ["«número» sin dígitos después", "Notificación sin número"],
  ["número de 9 dígitos sin marcador", "Pedido 123456789"],
  ["código sin marcador", "Su código 123456"],
  ["RUC sin marcador", "Constancia del RUC 20123456789"],
  ["fecha", "Recordatorio: vence el 20-11-2026"],
  ["5 caracteres, bajo el mínimo", "Aviso N° 12345"],
  ["5 caracteres con guion", "Aviso N° 12-34"],
  ["31 caracteres, sobre el máximo (no se recorta)", `Aviso N° ${"1234567890".repeat(3)}1`],
  ["el marcador va seguido de letras", "Aviso N° ABC-123456"],
  ["marcador y número separados por palabras", "Número de expediente 123456"],
  ["la corrida se corta en el espacio (5 dígitos)", "Aviso N° 12345 6789"],
  ["«numeros» no es marcador", "Numeros 123456"],
  ["marcador al final", "Resolución N°"],
];
