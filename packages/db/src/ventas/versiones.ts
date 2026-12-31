// Versiones de los montos de una venta (spec 059b, R-7 a R-11; migración 0115; 072, 0117). `venta` no cambia: es la versión 1. Corregir, poner
// en 0.00, volver al original, convertir a soles y confirmar que ya lo están insertan la siguiente con los 13 montos (060a) y su marca de
// moneda; vigente es la de mayor `n`. Los montos nuevos los calcula el dominio (`corregirVenta`, `ventaEnSoles`), que también rechaza lo que
// está por confirmar y «sin cambios»; aquí la BD es la última barrera (CHECK, trigger y única). Quien llama toma antes el advisory del libro
// y `venta_periodo FOR SHARE`, y relee la venta. Nada de esto registra montos.
import { consultar, leerPorIndice, VentasRepoError, type TxConsulta } from "./errores";
import { LATERAL_VERSION_VIGENTE, MARCA_DE_VERSION, montoVigente } from "./lectura";
import { MONTOS_EN_CERO, MONTOS_VENTA, montosDeFila, valoresDeMontos } from "./montos";
import type { AccionVersionVenta, DatosVersionVenta, MontosVentaDb, VersionVenta } from "./tipos";

const MONTOS = MONTOS_VENTA.join(", ");

// 072 (R-1): lo que se corrige, convierte o pone en 0.00 queda en soles.
const SQL_INSERTAR = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, moneda_montos, ${MONTOS})
  values ($1, $2, $3, $4::int + 1, $5, $6, 'PEN', ${MONTOS_VENTA.map((_, i) => `$${i + 7}`).join(", ")})`;

// De `venta` a la versión sin pasar por la aplicación: exacto, también si el total del SIRE no cuadra, y con su marca (072, R-8).
const SQL_VOLVER = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, moneda_montos, ${MONTOS})
  select cliente_id, periodo, id, $4::int + 1, $5, 'original', moneda_montos, ${MONTOS}
    from venta where cliente_id = $1 and periodo = $2 and id = $3`;

// 072 (R-8): los mismos montos vigentes, ahora con la marca. Tampoco pasan por la aplicación.
const SQL_CONFIRMAR = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, moneda_montos, ${MONTOS})
  select cliente_id, periodo, id, $4::int + 1, $5, 'confirmar', 'PEN', ${MONTOS_VENTA.map(montoVigente).join(", ")}
    from venta ${LATERAL_VERSION_VIGENTE}
    where cliente_id = $1 and periodo = $2 and id = $3`;

const MONTOS_TEXTO = MONTOS_VENTA.map((m) => `${m}::text as ${m}`).join(", ");
const SQL_VERSIONES = `select 1 as n, 'original' as accion, moneda_montos, ${MONTOS_TEXTO}, creada_por as usuario_id, creada_en
    from venta where cliente_id = $1 and periodo = $2 and id = $3
  union all
  select n, accion, ${MARCA_DE_VERSION} as moneda_montos, ${MONTOS_TEXTO}, usuario_id, creada_en
    from venta_version where cliente_id = $1 and periodo = $2 and venta_id = $3
  order by n`;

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
  insertar(tx, SQL_INSERTAR, [...comunes(d), accion, ...valoresDeMontos(m)]);

/**
 * Guarda los 13 montos corregidos (los calcula el dominio) como la versión `versionBase + 1`. Lanza VentasRepoError: `23505` si `versionBase`
 * ya no es la vigente (también con dos a la vez); `23514` si está excluida, el total no es la suma, no es de ese cliente y periodo o,
 * en dólares (072, R-9), está por confirmar o no tiene tipo de cambio.
 */
export async function corregirVenta(tx: TxConsulta, d: DatosVersionVenta & { montos: MontosVentaDb }): Promise<void> {
  await insertarMontos(tx, d, "corregir", d.montos);
}

/**
 * Deja los 13 montos en 0.00, también en una venta en dólares (R-11). La venta sigue en el libro. Rechazos: los de `corregirVenta`, salvo los
 * de una venta en dólares.
 */
export async function ponerVentaEnCero(tx: TxConsulta, d: DatosVersionVenta): Promise<void> {
  await insertarMontos(tx, d, "cero", MONTOS_EN_CERO);
}

/**
 * Vuelve a los montos de `venta`, con su marca, en una versión nueva: el historial queda. Una agregada en dólares sin marca vuelve a estar por
 * confirmar (072, R-8). Rechazos: los de `ponerVentaEnCero`.
 */
export async function volverVentaAlOriginal(tx: TxConsulta, d: DatosVersionVenta): Promise<void> {
  await insertar(tx, SQL_VOLVER, comunes(d));
}

/**
 * «Convertir a soles» (072, R-8): guarda los montos ya convertidos (`ventaEnSoles` del dominio) de una agregada en dólares por confirmar.
 * Lanza `23505` si `versionBase` ya no es la vigente; `23514` si no está por confirmar o no tiene tipo de cambio, y por lo mismo que
 * `corregirVenta`.
 */
export async function convertirVentaASoles(tx: TxConsulta, d: DatosVersionVenta & { montos: MontosVentaDb }): Promise<void> {
  await insertarMontos(tx, d, "convertir", d.montos);
}

/** «Ya están en soles» (072, R-8): los mismos montos vigentes, con la marca. Rechazos: los de `convertirVentaASoles`, salvo el tipo de cambio. */
export async function confirmarVentaEnSoles(tx: TxConsulta, d: DatosVersionVenta): Promise<void> {
  await insertar(tx, SQL_CONFIRMAR, comunes(d));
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
    montos: montosDeFila(f),
    monedaMontos: f.moneda_montos,
    usuarioId: f.usuario_id,
    creadaEn: f.creada_en,
  }));
}
