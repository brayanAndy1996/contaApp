// Spec 075 (0118, D-1, D-4, D-5): casilla «Activar buzón» del cliente (autorización para abrir en SUNAT los mensajes no leídos) y
// las aperturas automáticas de la revisión. Todo con la `tx` de withTenant: la RLS de `cliente` y `buzon_mensaje` acota al estudio.
//   leer   backend y worker. El nombre de quien la activó solo lo ve el backend (el worker no tiene SELECT en `usuario`).
//   fijar  solo backend (la guarda de 0118 rechaza a cualquier otro rol con 42501); quién = app.user_id, cuándo = now(). Sin cambio
//          no escribe (ni audita) y conserva quién y cuándo. Cliente inexistente o de otro estudio: BuzonRepoError P0002.
//   candidatos / marca de fallo  worker. La marca es un ENFRIAMIENTO (D-5, enmienda T14 r2): el mensaje marcado hace menos de
//          HORAS_ENFRIAMIENTO_APERTURA_BD no es candidato; pasado ese tiempo vuelve, detrás de los nunca marcados (así un mensaje
//          «veneno» no encabeza el lote). Marcar de nuevo reinicia el enfriamiento.
import { BuzonRepoError, consultar, type TxConsulta } from "./errores";

/** Tope de aperturas automáticas por revisión (= TOPE_APERTURAS_REVISION del dominio). */
export const TOPE_APERTURAS_REVISION_BD = 10;

/** Horas que un mensaje con apertura automática fallida deja de ser candidato (= HORAS_ENFRIAMIENTO_APERTURA del dominio). */
export const HORAS_ENFRIAMIENTO_APERTURA_BD = 24;

/** Tope del enfriamiento que admite el repositorio (30 días). */
const MAX_HORAS_ENFRIAMIENTO = 720;

export interface LecturaCompletaBuzon {
  activa: boolean;
  /** Nombre de quien la activó (null en el worker, si el usuario ya no existe o no es del estudio). */
  activadaPor: string | null;
  activadaEn: Date | null;
}

const SQL_LEER = `select c.buzon_lectura_completa as activa, c.buzon_lectura_por as por, c.buzon_lectura_en as en,
       has_table_privilege(current_user, 'public.usuario', 'SELECT') as ve_usuario
  from public.cliente c
 where c.id = $1`;

const SQL_NOMBRE = "select u.nombre from public.usuario u where u.id = $1";

const SQL_FIJAR = `update public.cliente
   set buzon_lectura_completa = $2::boolean,
       buzon_lectura_por = case when $2::boolean then nullif(current_setting('app.user_id', true), '')::uuid end,
       buzon_lectura_en = case when $2::boolean then now() end
 where id = $1 and buzon_lectura_completa is distinct from $2::boolean`;

const SQL_EXISTE = "select 1 from public.cliente where id = $1";

const SQL_CANDIDATOS = `select m.id
  from public.buzon_mensaje m
 where m.cliente_id = $1 and m.contenido_ruta is null
   and (m.apertura_auto_fallida_en is null or m.apertura_auto_fallida_en <= now() - make_interval(hours => $3::int))
 order by (m.apertura_auto_fallida_en is not null), m.fecha desc, m.id desc
 limit $2`;

const SQL_MARCAR = "update public.buzon_mensaje set apertura_auto_fallida_en = now() where id = $1";

/** Autorización vigente del cliente; null si no existe o es de otro estudio. */
export async function leerLecturaCompleta(
  tx: TxConsulta,
  clienteId: string,
): Promise<LecturaCompletaBuzon | null> {
  const { rows } = await consultar(tx, SQL_LEER, [clienteId]);
  const f = rows[0];
  if (!f) return null;
  let activadaPor: string | null = null;
  if (f.por !== null && f.ve_usuario === true) {
    const u = await consultar(tx, SQL_NOMBRE, [f.por]);
    activadaPor = (u.rows[0]?.nombre as string | undefined) ?? null;
  }
  return {
    activa: f.activa === true,
    activadaPor,
    activadaEn: f.en === null ? null : new Date(f.en as string | Date),
  };
}

/** Activa o desactiva la casilla (solo backend). Audita el trigger de 0118 cuando cambia. */
export async function fijarLecturaCompleta(
  tx: TxConsulta,
  clienteId: string,
  activa: boolean,
): Promise<void> {
  const r = await consultar(tx, SQL_FIJAR, [clienteId, activa]);
  if (r.rowCount > 0) return;
  const e = await consultar(tx, SQL_EXISTE, [clienteId]);
  if (e.rowCount === 0) throw new BuzonRepoError("P0002");
}

/**
 * Mensajes del cliente sin contenido y fuera del enfriamiento de una apertura automática fallida (worker): primero los nunca
 * marcados, luego los que salieron del enfriamiento; en cada grupo, los más recientes primero.
 */
export async function candidatosAperturaBuzon(
  tx: TxConsulta,
  clienteId: string,
  tope: number,
  horasEnfriamiento: number = HORAS_ENFRIAMIENTO_APERTURA_BD,
): Promise<Array<{ id: string }>> {
  if (
    !Number.isInteger(tope) ||
    tope < 1 ||
    tope > TOPE_APERTURAS_REVISION_BD ||
    !Number.isInteger(horasEnfriamiento) ||
    horasEnfriamiento < 1 ||
    horasEnfriamiento > MAX_HORAS_ENFRIAMIENTO
  ) {
    throw new BuzonRepoError("22023");
  }
  const { rows } = await consultar(tx, SQL_CANDIDATOS, [clienteId, tope, horasEnfriamiento]);
  return rows.map((f) => ({ id: f.id as string }));
}

/** Marca el fallo de una apertura automática: el mensaje no es candidato durante el enfriamiento (worker). */
export async function marcarAperturaFallidaBuzon(
  tx: TxConsulta,
  mensajeId: string,
): Promise<void> {
  await consultar(tx, SQL_MARCAR, [mensajeId]);
}
