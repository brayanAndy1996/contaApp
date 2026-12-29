// Planificación del complemento de una descarga o importación (spec 013, D16 y D18; CA-11). Genérica por
// libro (014 la reutiliza): no sabe qué campos son ni maneja montos; cada persistidor decide qué `campos`
// compara. Solo informa, nunca decide actualizar. Pura, idempotente y sin mutar las entradas.
import type { Entero } from "../texto/entero";

export type CamposComparables = Readonly<Record<string, string>>;
export type OrigenExistente = "sire" | "manual";

/** Lo que se compara de un lado. */
export interface LadoComplemento {
  readonly campos: CamposComparables;
  /** 060 (R-3): fecha AAAA-MM-DD del documento modificado de una nota. No se compara: solo la lee la equivalencia. */
  readonly modFecha?: string | null;
}

export interface ExistenteComplemento extends LadoComplemento {
  readonly clave: string;
  readonly origen: OrigenExistente;
}

export interface RecibidaComplemento extends LadoComplemento {
  readonly clave: string;
}

/**
 * 060 (R-3): de los campos que difieren, los que de verdad son distintos. Es del libro (en ventas, `notaEquivalente`); si no queda
 * ninguno, la fila es igual.
 */
export type EquivalenciaComplemento = (e: {
  readonly clave: string;
  readonly existente: LadoComplemento;
  readonly recibida: LadoComplemento;
  /** En orden alfabético; nunca vacía. */
  readonly difieren: readonly string[];
}) => readonly string[];

export interface DiferenciaComplemento {
  readonly clave: string;
  readonly origenExistente: OrigenExistente;
  /** Nombres de los campos que difieren, en orden alfabético. */
  readonly campos: readonly string[];
  /** Valor recibido de esos campos (si la recibida no trae el campo, no hay valor). */
  readonly valoresSire: Readonly<Record<string, string>>;
}

export interface PlanComplemento {
  /** Claves recibidas que no existen, en el orden de llegada. */
  readonly nuevas: readonly string[];
  readonly iguales: Entero;
  readonly distintas: readonly DiferenciaComplemento[];
}

function comparar(a: string, b: string): -1 | 0 | 1 {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Los valores deben ser cadenas: nunca number para dinero. */
function asegurarCadenas(campos: CamposComparables): void {
  for (const nombre of Object.keys(campos)) {
    if (typeof campos[nombre] !== "string") throw new TypeError("Los campos del complemento deben ser cadenas.");
  }
}

/** Nombres que difieren (presente en un solo lado cuenta como diferente), en orden alfabético. */
function camposQueDifieren(base: CamposComparables, recibida: CamposComparables): string[] {
  const nombres = new Set([...Object.keys(base), ...Object.keys(recibida)]);
  const difieren: string[] = [];
  for (const n of nombres) {
    const enBase = Object.hasOwn(base, n);
    const enRecibida = Object.hasOwn(recibida, n);
    if (enBase !== enRecibida || (base[n] as string) !== (recibida[n] as string)) difieren.push(n);
  }
  return difieren.sort(comparar);
}

function diferencia(
  clave: string,
  origenExistente: OrigenExistente,
  difieren: readonly string[],
  recibida: CamposComparables,
): DiferenciaComplemento {
  // fromEntries crea propiedades propias: un campo llamado `__proto__` no toca el prototipo.
  const valoresSire = Object.fromEntries(difieren.filter((n) => Object.hasOwn(recibida, n)).map((n) => [n, recibida[n] as string]));
  return { clave, origenExistente, campos: [...difieren], valoresSire };
}

/**
 * Compara lo recibido con lo existente. Un comprobante repetido dentro de lo recibido (D18) conserva su
 * primera aparición: la primera decide si es nueva, igual o distinta frente a lo existente; las siguientes
 * se comparan con ella y cuentan como iguales o distintas (su `origenExistente` es el de la fila que
 * queda guardada: el de la existente o `sire`). Así `recibidas = nuevas + iguales + distintas`.
 * `equivalencia` (060) solo corre si algo difiere; sin ella, cuenta todo lo que difiere.
 */
export function planificarComplemento(
  existentes: readonly ExistenteComplemento[],
  recibidas: readonly RecibidaComplemento[],
  equivalencia?: EquivalenciaComplemento,
): PlanComplemento {
  const porClave = new Map<string, ExistenteComplemento>();
  for (const e of existentes) {
    asegurarCadenas(e.campos);
    if (!porClave.has(e.clave)) porClave.set(e.clave, e);
  }
  // Fechas del modificado que trae cada clave; con más de una no se completa ninguna y no se sabe de qué periodo es la nota.
  const fechas = new Map<string, Set<string>>();
  for (const r of recibidas) {
    asegurarCadenas(r.campos);
    if (equivalencia === undefined || !r.modFecha) continue;
    const vistas = fechas.get(r.clave);
    if (vistas === undefined) fechas.set(r.clave, new Set([r.modFecha]));
    else vistas.add(r.modFecha);
  }

  const primeras = new Map<string, RecibidaComplemento>();
  const nuevas: string[] = [];
  const distintas: DiferenciaComplemento[] = [];
  let iguales = 0;
  for (const r of recibidas) {
    const existente = porClave.get(r.clave);
    const primera = primeras.get(r.clave);
    const base = primera ?? existente;
    if (primera === undefined) primeras.set(r.clave, r);
    if (base === undefined) {
      nuevas.push(r.clave);
      continue;
    }
    let difieren: readonly string[] = camposQueDifieren(base.campos, r.campos);
    if (difieren.length > 0 && equivalencia !== undefined) {
      // La fecha guardada manda también frente a una repetida, que se compara con la primera aparición. Si la guardada no tiene
      // y lo recibido se contradice, no hay fecha en ningún lado (H-060-1).
      const sinFecha = existente !== undefined && !existente.modFecha && (fechas.get(r.clave)?.size ?? 0) > 1;
      const modFecha = sinFecha ? null : existente?.modFecha || base.modFecha || null;
      const recibida = sinFecha ? { campos: r.campos, modFecha } : r;
      difieren = equivalencia({ clave: r.clave, existente: { campos: base.campos, modFecha }, recibida, difieren });
    }
    if (difieren.length === 0) iguales++;
    else distintas.push(diferencia(r.clave, existente?.origen ?? "sire", difieren, r.campos));
  }
  return { nuevas, iguales, distintas };
}
