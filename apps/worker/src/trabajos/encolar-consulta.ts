// Encolado de la siguiente consulta del ticket del envío a SUNAT (spec 032, plan D-22, R-6). El worker no tiene INSERT en job_registro
// (0018): encola con la función acotada `envio_sire_encolar_consulta` de 0104, que fija tipo, cola, canal, prioridad (`programado`,
// D-23), RUC, max_intentos y la clave de dedupe, y no duplica la consulta que ya esté en cola. Mismo modelo que `encolar-xml.ts`:
// `withTenant` -> encolar (solo BD) -> commit -> y solo entonces la pista en Redis (sus fallos no se propagan: el reconciliador repone).
// La espera la cumple la BD (`disponible_desde`): el despachador no toma el trabajo antes.
import { encolarConsultaTicket, type ContappDb } from "@contapp/db";
import { publicar } from "@contapp/queue";
import type { RedisEncolado } from "./encolar-xml.js";
import type { EncoladoConsulta } from "./procesadores/envios-comun.js";

export interface DepsEncolarConsulta {
  db: Pick<ContappDb, "withTenant">;
  redis?: Pick<RedisEncolado, "zadd" | "sadd">;
  prefijo?: string;
}

/** `encolar` de los procesadores de envío. Lanza el error de la BD (el procesador lo registra con un código y sigue, R-3). */
export function crearEncoladoConsulta(d: DepsEncolarConsulta): (e: EncoladoConsulta) => Promise<void> {
  return async (e) => {
    const r = await d.db.withTenant({ tenantId: e.tenantId }, (tx) =>
      encolarConsultaTicket(tx, { envioId: e.parametros.envioId, disponibleDesde: e.disponibleDesde }),
    );
    if (!r.nuevo || d.redis === undefined) return;
    await publicar(
      d.redis,
      [{ id: r.trabajoId, tenantId: e.tenantId, cola: "sire", prioridad: "programado", creadoEn: r.creadoEn }],
      d.prefijo === undefined ? {} : { prefijo: d.prefijo },
    );
  };
}
