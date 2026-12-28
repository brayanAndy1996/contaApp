// Lecturas que buscan algo por cada compra (su versión vigente, la 1, su evaluación) o por cada venta (su versión vigente y su exclusión,
// spec 059b): por índice, digan lo que digan las estadísticas (spec 058, D-3).
//
// Tras borrar muchas versiones quedan pocas filas vivas y un índice con cientos de páginas (el vacuum recorta la tabla, no el índice).
// PostgreSQL reparte esas páginas entre las filas que cree que hay, la búsqueda por la única (tenant_id, compra_id, n) le parece más cara que
// recorrer la tabla y la recorre entera por CADA compra: de 2 a 3 s con 5.000, hasta el siguiente ANALYZE. El `offset 0` de los lateral y el
// índice parcial de 0053 dejan un solo índice posible, pero no impiden el recorrido.
//
// `porIndice` apaga `enable_seqscan` mientras dura `fn` y lo repone: todo lo que leen estas consultas tiene su índice. No se pone en la
// conexión ni se deja hasta el final de la transacción porque lo que sigue (escrituras, triggers y FK, cuyos planes PostgreSQL guarda para
// toda la sesión) debe planificarse como siempre. Es local a la transacción: aunque no se llegara a reponer, no pasa a la siguiente del pool.
import { ComprasRepoError, type TxConsulta } from "./errores";

/** Fija el valor y devuelve el que había: va antes en la lista, y PostgreSQL la evalúa en orden. */
const SQL_FIJAR = "select current_setting('enable_seqscan') as antes, set_config('enable_seqscan', $1, true)";

/** Lecturas en curso por transacción: anidadas o simultáneas, solo la primera lo apaga y solo la última lo repone. */
const enCurso = new WeakMap<TxConsulta, { lecturas: number; antes: string }>();

type AError = (e: unknown) => Error;

async function fijar(tx: TxConsulta, valor: string, aError: AError): Promise<string> {
  try {
    const r = await tx.query(SQL_FIJAR, [valor]);
    return (r.rows[0]?.antes as string | undefined) ?? "on";
  } catch (e) {
    throw aError(e);
  }
}

/**
 * Ejecuta `fn` (solo lecturas) con `enable_seqscan` apagado en `tx`. Cuesta dos viajes a la base, también si `fn` lee varias veces.
 * `aError` es el error del repositorio que lee (ventas y prorrata pasan el suyo): con él sale un fallo al fijar o reponer el ajuste.
 */
export async function porIndice<T>(
  tx: TxConsulta,
  fn: () => Promise<T>,
  aError: AError = (e) => ComprasRepoError.desde(e),
): Promise<T> {
  const abierta = enCurso.get(tx);
  // `pg` ejecuta en orden lo que se le pide por la misma conexión: quien llega segundo ya lee con el ajuste puesto.
  const estado = abierta ?? { lecturas: 0, antes: "on" };
  estado.lecturas += 1;
  enCurso.set(tx, estado);
  let resultado: T;
  try {
    if (abierta === undefined) estado.antes = await fijar(tx, "off", aError);
    resultado = await fn();
  } catch (e) {
    // Con la transacción abortada no se puede reponer: lo hace el ROLLBACK. Sale el error de la lectura, no el de reponer.
    await cerrar(tx, estado, aError).catch(() => undefined);
    throw e;
  }
  await cerrar(tx, estado, aError);
  return resultado;
}

async function cerrar(tx: TxConsulta, estado: { lecturas: number; antes: string }, aError: AError): Promise<void> {
  estado.lecturas -= 1;
  if (estado.lecturas > 0) return;
  enCurso.delete(tx);
  if (estado.antes !== "off") await fijar(tx, estado.antes, aError);
}
