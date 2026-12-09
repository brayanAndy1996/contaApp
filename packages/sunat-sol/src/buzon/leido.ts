// 046 · T11 r2 · Regla ÚNICA del leído de un mensaje en la sesión (H2, R2-H2). Pura (sin IO). La usan el listado, la
// búsqueda de «Abrir» y la confirmación (H3): cada aparición de un código en el JSON pasa por `decidirLeido`. Un código que
// aparece con leídos distintos o en las dos bandejas queda NO leído para el resto de la sesión (falla cerrado).
import type { TipoMsj } from "./json.js";

export interface InfoMensaje {
  /** Leído según TODO el JSON visto en la sesión: cualquier contradicción lo deja en `false` (H2). */
  leido: boolean;
  tipoMsj: TipoMsj;
  /** Última página de su bandeja donde apareció. */
  pagina: number;
  /** Apareció con leídos o bandejas distintos: no se abre en esta sesión. */
  contradictorio: boolean;
}

/** Una aparición del código en una página validada del visor. */
export interface Aparicion {
  leido: boolean;
  tipoMsj: TipoMsj;
  pagina: number;
}

/** Combina lo ya sabido del código (`previo`) con una aparición nueva. Nunca vuelve a dar leído a un contradictorio. */
export function decidirLeido(previo: InfoMensaje | undefined, a: Aparicion): InfoMensaje {
  if (previo === undefined) return { leido: a.leido, tipoMsj: a.tipoMsj, pagina: a.pagina, contradictorio: false };
  const contradictorio = previo.contradictorio || previo.leido !== a.leido || previo.tipoMsj !== a.tipoMsj;
  return {
    leido: previo.leido && !contradictorio,
    tipoMsj: previo.tipoMsj,
    pagina: previo.tipoMsj === a.tipoMsj ? a.pagina : previo.pagina,
    contradictorio,
  };
}
