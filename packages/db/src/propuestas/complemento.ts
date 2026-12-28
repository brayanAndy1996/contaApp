// Aplicación del complemento de una propuesta (spec 013, D3, D16, D18; CA-11). Es la misma secuencia para la descarga del
// worker y para la importación del backend, y para cualquier libro (014 la reutiliza): bloqueo advisory (cliente, periodo,
// libro) -> existentes -> plan -> encabezado -> diferencias -> filas nuevas. Todo dentro de la
// transacción de `withTenant` que recibe: o se guarda completo o no se guarda nada.
//
// No conoce el dominio (`packages/db` no depende de `packages/domain`): quien llama pasa `planificar` (por lo común,
// `planificarComplemento`). Tampoco conoce las columnas de ningún libro: `existentes` e `insertar` son del persistidor.
import { createHash } from "node:crypto";
import {
  bloquearPeriodoLibro,
  crearPropuesta,
  insertarDiferencias,
  type FuentePropuesta,
  type LibroPropuesta,
  type NuevaDiferencia,
  type PropuestaFila,
} from "./repositorio";
import type { TxConsulta } from "./errores";
import { MONTOS_OPCIONALES } from "../ventas/montos";
import { fusionarDatosOficiales, type DatosOficialesDb } from "../datos-oficiales";

/** Una fila recibida, validada y con sus campos normalizados. `datos` es lo que `insertar` sabe guardar. */
export interface FilaComplementable<D = unknown> {
  /** `claveNormalizada` (D17). */
  clave: string;
  /** Cadenas con la escala de la columna: lo que se compara contra lo guardado. */
  campos: Readonly<Record<string, string>>;
  /**
   * Spec 060a (R-3): fecha del documento que modifica una nota, AAAA-MM-DD. Va fuera de `campos` porque no se compara: `planificar` la usa
   * para saber si base y descuento son equivalentes. Solo ventas.
   */
  modFecha?: string | null;
  datos: D;
}

export interface ExistenteComplementable {
  clave: string;
  origen: "sire" | "manual";
  campos: Readonly<Record<string, string>>;
  /** Como en `FilaComplementable`, la ya guardada. */
  modFecha?: string | null;
}

export interface PlanComplementable {
  readonly nuevas: readonly string[];
  readonly iguales: number;
  readonly distintas: readonly {
    readonly clave: string;
    readonly origenExistente: "sire" | "manual";
    readonly campos: readonly string[];
    readonly valoresSire: Readonly<Record<string, string>>;
  }[];
}

export interface EntradaComplemento<F extends FilaComplementable, T extends TxConsulta = TxConsulta> {
  clienteId: string;
  /** AAAAMM. */
  periodo: string;
  libro: LibroPropuesta;
  fuente: FuentePropuesta;
  /** SHA-256 hexadecimal del contenido recibido. */
  hash: string;
  usuarioId: string;
  trabajoId: string | null;
  /** Todas las recibidas, en el orden en que llegaron (la primera aparición de una clave repetida decide, D18). */
  filas: readonly F[];
  /** Lo ya guardado del periodo (sire y manual); se llama con el bloqueo tomado. */
  leerExistentes(tx: T): Promise<readonly ExistenteComplementable[]>;
  /** `planificarComplemento` del dominio: pura, sin IO. */
  planificar(
    existentes: readonly ExistenteComplementable[],
    recibidas: readonly { clave: string; campos: Readonly<Record<string, string>>; modFecha?: string | null }[],
  ): PlanComplementable;
  /** Inserta las filas nuevas con su propuesta. Nunca actualiza. */
  insertar(tx: T, propuestaId: string, nuevas: readonly F[]): Promise<void>;
  /**
   * Opcional (043, R-8): recibe las filas «iguales» (una por clave ya guardada que no difiere, con los datos para SUNAT de sus
   * apariciones fusionados, H-043-R2-3/4) para completar sus datos para SUNAT en NULL. Nunca toca montos ni lo que compara el plan.
   */
  completar?(tx: T, iguales: readonly F[]): Promise<void>;
}

/**
 * El tope de 20.000 es de las filas recibidas en esa descarga o importación (D19) y lo aplica quien llama antes de
 * abrir la transacción; aquí no hay tope sobre lo ya guardado del periodo.
 */
export interface ResultadoComplemento {
  propuesta: PropuestaFila;
  plan: PlanComplementable;
}

/** Claves de una diferencia: `tipo|SERIE|numero` (D17); ninguna parte contiene `|`. */
function partesDeClave(clave: string): [string, string, string] {
  const [tipo = "", serie = "", numero = ""] = clave.split("|");
  return [tipo, serie, numero];
}

/**
 * Las filas «iguales» del plan: una por clave que no es nueva ni tiene ninguna diferencia (una clave con alguna diferencia, también entre
 * dos apariciones en lo recibido, queda fuera). Siempre una sola fila por clave: `completar_datos_compras` no debe recibir claves repetidas.
 * Con la clave repetida (R-8, H-043-R2-3/4), la fila es la primera aparición con `datos.datosOficiales` fusionados de todas: cada dato toma
 * el primer valor no vacío y, si dos apariciones traen valores distintos, ese dato no se completa (`fusionarDatosOficiales`).
 */
function igualesDe<F extends FilaComplementable>(filas: readonly F[], plan: PlanComplementable): F[] {
  const fuera = new Set<string>([...plan.nuevas, ...plan.distintas.map((d) => d.clave)]);
  const grupos = new Map<string, F[]>();
  for (const f of filas) {
    if (fuera.has(f.clave)) continue;
    const g = grupos.get(f.clave);
    if (g === undefined) grupos.set(f.clave, [f]);
    else g.push(f);
  }
  return [...grupos.values()].map(([primera, ...resto]) => (resto.length === 0 ? primera! : fusionar(primera!, resto)));
}

/** `datos` de una fila del persistidor, si es un objeto (con `datosOficiales` opcional). */
type ConDatosOficiales = { datosOficiales?: DatosOficialesDb } & Record<string, unknown>;
const datosObjeto = (f: FilaComplementable): ConDatosOficiales | null =>
  typeof f.datos === "object" && f.datos !== null ? (f.datos as ConDatosOficiales) : null;

/** La primera aparición con los datos para SUNAT fusionados de todas (los demás datos y los montos, los de la primera). */
function fusionar<F extends FilaComplementable>(primera: F, resto: readonly F[]): F {
  const datos = datosObjeto(primera);
  if (datos === null) return primera;
  const fusion = fusionarDatosOficiales([primera, ...resto].map((f) => datosObjeto(f)?.datosOficiales));
  const nuevos: ConDatosOficiales = { ...datos };
  if (fusion === undefined) delete nuevos.datosOficiales;
  else nuevos.datosOficiales = fusion;
  return { ...primera, datos: nuevos };
}

export async function aplicarComplemento<F extends FilaComplementable, T extends TxConsulta>(
  tx: T,
  e: EntradaComplemento<F, T>,
): Promise<ResultadoComplemento> {
  await bloquearPeriodoLibro(tx, e.clienteId, e.periodo, e.libro);
  const existentes = await e.leerExistentes(tx);
  const plan = e.planificar(
    existentes,
    e.filas.map((f) => ({ clave: f.clave, campos: f.campos, ...(f.modFecha === undefined ? {} : { modFecha: f.modFecha }) })),
  );

  // La primera aparición de cada clave nueva es la que se guarda (D18).
  const porGuardar = new Set(plan.nuevas);
  const nuevas: F[] = [];
  for (const f of e.filas) if (porGuardar.delete(f.clave)) nuevas.push(f);

  const propuesta = await crearPropuesta(tx, {
    clienteId: e.clienteId,
    periodo: e.periodo,
    libro: e.libro,
    fuente: e.fuente,
    hash: e.hash,
    filasRecibidas: e.filas.length,
    filasNuevas: plan.nuevas.length,
    filasIguales: plan.iguales,
    filasDistintas: plan.distintas.length,
    usuarioId: e.usuarioId,
    trabajoId: e.trabajoId,
  });
  const diferencias: NuevaDiferencia[] = plan.distintas.map((x) => {
    const [tipo, serie, numero] = partesDeClave(x.clave);
    return {
      clave: x.clave,
      tipo,
      serie,
      numero,
      origenExistente: x.origenExistente,
      campos: [...x.campos],
      valoresSire: { ...x.valoresSire },
    };
  });
  await insertarDiferencias(tx, propuesta.id, diferencias);
  await e.insertar(tx, propuesta.id, nuevas);
  if (e.completar !== undefined) {
    const iguales = igualesDe(e.filas, plan);
    if (iguales.length > 0) await e.completar(tx, iguales);
  }
  return { propuesta, plan };
}

/** Una fila para el hash: la clave de lo recibido tal como llegó (tipo, serie y número) y sus campos comparables. */
export interface FilaParaHash {
  tipo: string;
  serie: string;
  numero: string;
  campos: Readonly<Record<string, string>>;
}

/**
 * Hash del contenido recibido (`propuesta.hash`): no depende del orden de las filas ni de nada ajeno a ellas, así que el
 * mismo conjunto da siempre el mismo SHA-256, venga del SIRE o de un archivo. Cada fila entra con sus valores tal como
 * llegaron; las filas se ordenan antes de resumir. Los montos que pueden faltar en `campos` (060a) suman además su nombre: sin él, el mismo
 * valor en descuento de base o en descuento de IGV daría el mismo hash. Sin ninguno, el hash es el de siempre (CA-7).
 */
export function hashContenido(libro: string, periodo: string, filas: readonly FilaParaHash[]): string {
  const lineas = filas
    .map((f) =>
      JSON.stringify([
        f.tipo,
        f.serie,
        f.numero,
        ...Object.keys(f.campos)
          .sort()
          .map((k) => f.campos[k]),
        ...MONTOS_OPCIONALES.filter((k) => Object.hasOwn(f.campos, k)),
      ]),
    )
    .sort();
  const h = createHash("sha256");
  h.update(JSON.stringify([libro, periodo, lineas]));
  return h.digest("hex");
}
