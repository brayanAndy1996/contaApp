// Versiones de los montos de una venta (spec 059b, R-7 a R-11; migración 0115). `venta` no cambia: es la versión 1. Corregir, poner en 0.00 y
// volver al original insertan la siguiente con los 8 montos; vigente es la de mayor `n`. Los montos corregidos los calcula el dominio
// (`corregirVenta`), que también rechaza el USD y «sin cambios»; aquí la BD es la última barrera (CHECK, trigger y única). Quien llama toma
// antes el advisory del libro y `venta_periodo FOR SHARE`, y relee la venta. Nada de esto registra montos.
import { consultar, leerPorIndice, VentasRepoError, type TxConsulta } from "./errores";
import { MONTOS_VENTA } from "./lectura";
import type { AccionVersionVenta, DatosVersionVenta, MontosVentaDb, VersionVenta } from "./tipos";

const MONTOS = MONTOS_VENTA.join(", ");

const SQL_INSERTAR = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, ${MONTOS})
  values ($1, $2, $3, $4::int + 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`;

// De `venta` a la versión sin pasar por la aplicación: exacto, también si el total del SIRE no cuadra.
const SQL_VOLVER = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, ${MONTOS})
  select cliente_id, periodo, id, $4::int + 1, $5, 'original', ${MONTOS}
    from venta where cliente_id = $1 and periodo = $2 and id = $3`;

const MONTOS_TEXTO = MONTOS_VENTA.map((m) => `${m}::text as ${m}`).join(", ");
const SQL_VERSIONES = `select 1 as n, 'original' as accion, ${MONTOS_TEXTO}, creada_por as usuario_id, creada_en
    from venta where cliente_id = $1 and periodo = $2 and id = $3
  union all
  select n, accion, ${MONTOS_TEXTO}, usuario_id, creada_en
    from venta_version where cliente_id = $1 and periodo = $2 and venta_id = $3
  order by n`;

const CERO: MontosVentaDb = {
  baseGravada: "0.00",
  igv: "0.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "0.00",
};

const RECHAZADA = "23514";
/** La versión base ya no es la vigente. */
const VERSION_OBSOLETA = "23505";
/** El trigger de 0115 marca así «n no es la siguiente»: es el mismo rechazo que la única, visto antes. */
const N_SIGUIENTE = "venta_version_n_siguiente";

/** Inserta UNA versión o lanza: que no se escriba nada nunca pasa por éxito. */
async function insertar(tx: TxConsulta, texto: string, valores: unknown[]): Promise<void> {
  let filas: number;
  try {
    filas = (await tx.query(texto, valores)).rowCount ?? 0;
  } catch (e) {
    if ((e as { constraint?: unknown } | null)?.constraint === N_SIGUIENTE) throw new VentasRepoError(VERSION_OBSOLETA);
    throw VentasRepoError.desde(e);
  }
  // La venta no está en ese cliente y periodo (o es de otro estudio): lo mismo que responde el trigger a las otras dos escrituras.
  if (filas !== 1) throw new VentasRepoError(RECHAZADA);
}

const comunes = (d: DatosVersionVenta): unknown[] => [d.clienteId, d.periodo, d.ventaId, d.versionBase, d.usuarioId];

const insertarMontos = (tx: TxConsulta, d: DatosVersionVenta, accion: AccionVersionVenta, m: MontosVentaDb): Promise<void> =>
  insertar(tx, SQL_INSERTAR, [
    ...comunes(d),
    accion,
    m.baseGravada,
    m.igv,
    m.exonerada,
    m.inafecta,
    m.isc,
    m.icbper,
    m.otros,
    m.total,
  ]);

/**
 * Guarda los 8 montos corregidos (los calcula el dominio) como la versión `versionBase + 1`. Lanza VentasRepoError: `23505` si `versionBase`
 * ya no es la vigente (también con dos a la vez); `23514` si está excluida, es en dólares, el total no es la suma o no es de ese cliente y
 * periodo.
 */
export async function corregirVenta(tx: TxConsulta, d: DatosVersionVenta & { montos: MontosVentaDb }): Promise<void> {
  await insertarMontos(tx, d, "corregir", d.montos);
}

/** Deja los 8 montos en 0.00, también en una venta en dólares (R-11). La venta sigue en el libro. Rechazos: los de `corregirVenta`. */
export async function ponerVentaEnCero(tx: TxConsulta, d: DatosVersionVenta): Promise<void> {
  await insertarMontos(tx, d, "cero", CERO);
}

/** Vuelve a los montos de `venta` con una versión nueva: el historial queda. Rechazos: los de `corregirVenta`. */
export async function volverVentaAlOriginal(tx: TxConsulta, d: DatosVersionVenta): Promise<void> {
  await insertar(tx, SQL_VOLVER, comunes(d));
}

/** Todas las versiones de la venta, de la 1 (los montos de `venta`) a la vigente; `[]` si no es de ese cliente y periodo. */
export async function leerVersionesVenta(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<VersionVenta[]> {
  const r = await leerPorIndice(tx, () => consultar(tx, SQL_VERSIONES, [clienteId, periodo, ventaId]));
  return r.rows.map((f) => ({
    n: f.n,
    accion: f.accion,
    montos: {
      baseGravada: f.base_gravada,
      igv: f.igv,
      exonerada: f.exonerada,
      inafecta: f.inafecta,
      isc: f.isc,
      icbper: f.icbper,
      otros: f.otros,
      total: f.total,
    },
    usuarioId: f.usuario_id,
    creadaEn: f.creada_en,
  }));
}
