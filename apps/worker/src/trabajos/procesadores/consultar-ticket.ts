// Procesador de `sire.ticket.consultar` (spec 032; R-6, P-8, P-9, P-11, P-12; CA-5, CA-6, CA-9; plan D-3, D-4, D-7, D-8, D-19,
// D-21, U-4). Seguimiento, «Verificar» y «Consultar de nuevo»: UNA consulta por trabajo (no sondea dentro del trabajo) y nunca
// escribe ante SUNAT.
//  - `en_proceso`, `sin_respuesta`, `estado_desconocido` → `consultarTicket`. En proceso → sigue `en_proceso` con otra consulta
//    diferida (5 s, 15 s, 30 s, 60 s y luego cada 5 min según la antigüedad); con 24 h desde `creado_en` y el envío YA en
//    `en_proceso` antes de consultar → `sin_respuesta` sin encolar (D-19). 03 → `con_errores` con el reporte guardado en
//    `envios/{tenant}/{cliente}/{envioId}.zip` (D-10) y sus errores legibles (P-8); 04/06 → `sin_errores`; otro → `estado_desconocido`.
//  - `incierto` de `reemplazar` → `buscarTicketPorArchivo` excluyendo todos los tickets conocidos del (cliente, periodo, libro)
//    (D-8): coincidencia → `en_proceso` con ese ticket; sin coincidencia → `incierto` con `sin_coincidencia_en` (permite
//    «Reenviar», D-4); ambiguo (`ErrorPortalSire`) → sigue `incierto` SIN `sin_coincidencia_en` y el trabajo termina normal (U-4).
//  - `incierto` de `aceptar`/`preliminar` (P-12, D-9): no hay nombre con que emparejar → sin coincidencia, sin llamar a SUNAT.
//  - `SIRE_ESCRITURA=off` (D-21): no llama a SUNAT; `en_proceso` con menos de 24 h se vuelve a encolar, con 24 h o más pasa a
//    `sin_respuesta`; los demás estados no cambian. La bandera del estudio no detiene el seguimiento (no escribe).
//  - D-27: una respuesta del seguimiento que no se entiende (`codEstadoProceso` ausente, nulo, numérico; HTML; el ticket ya no
//    aparece: `ErrorPortalSire`/`ErrorDatosSire` de `consultarTicket`) → `estado_desconocido` con alerta (R-6), nunca un error final
//    con el envío `en_proceso`.
//  - Un fallo del puerto (transitorio, credencial) se propaga sin cambiar el envío (008 reintenta: el tipo es idempotente). Si la
//    consulta termina `error`/`cancelado` sin otra viva, el trigger de 0106 deja el envío en `sin_respuesta` (D-26). No poder encolar
//    la siguiente consulta termina el trabajo en error (`ErrorFinalInterno`, D-26).
import {
  ESTADOS_ENVIO_SIRE_FINALES_BD,
  listarEnvios,
  type EnvioSireFila,
  type ErrorSunatEnvio,
  type EstadoEnvioSire,
} from "@contapp/db";
import { SIRE_TICKET_CONSULTAR } from "@contapp/queue";
import { rutaReporteEnvio } from "@contapp/storage";
import { ErrorDatos, ErrorDatosSire, ErrorPortalSire, type EstadoTicketSire } from "@contapp/sunat";
import type { ContextoProcesador, Procesador, TrabajoEnCurso } from "../ejecutor.js";
import {
  ahoraDe,
  ctxBd,
  encolarConsulta,
  envioIdDe,
  esperaPorAntiguedad,
  estadoActual,
  esTransicionInvalida,
  leerEnvioDelTrabajo,
  leerReporteErrores,
  log,
  MIN,
  tokenDe,
  TOPE_SEGUIMIENTO_MS,
  transicionar,
  type DepsEnvio,
} from "./envios-comun.js";

const FINALES: readonly string[] = ESTADOS_ENVIO_SIRE_FINALES_BD;
/** Reportes de un ticket con errores que se descargan (el primero se guarda; los errores se leen de todos). */
const MAX_REPORTES = 5;

export interface ResultadoConsulta {
  envioId: string;
  estado: string;
  motivo?: string;
  coincidencia?: boolean;
}

export function consultarTicket(d: DepsEnvio): Procesador {
  return async (ctx: ContextoProcesador): Promise<ResultadoConsulta> => {
    const t = ctx.trabajo;
    const envioId = envioIdDe(SIRE_TICKET_CONSULTAR.parametros, t.parametros);
    const lectura = await d.db.withTenant(ctxBd(t), async (tx) => {
      const envio = await leerEnvioDelTrabajo(tx, t, envioId);
      const conocidos =
        envio.estado === "incierto" && envio.operacion === "reemplazar"
          ? (await listarEnvios(tx, { clienteId: envio.clienteId, periodo: envio.periodo, libro: envio.libro }, 200))
              .map((e) => e.numTicket)
              .filter((x): x is string => x !== null)
          : [];
      return { envio, conocidos };
    });
    const { envio } = lectura;
    if (envio.estado === "pendiente" || envio.estado === "subiendo") throw new ErrorDatos(); // aún no hay qué consultar
    if (FINALES.includes(envio.estado)) return { envioId, estado: envio.estado, motivo: "final" };

    try {
      if (d.sireEscritura === undefined) return await sinPuerto(d, t, envio);
      if (envio.estado === "incierto") return await verificar(d, ctx, envio, lectura.conocidos);
      return await seguir(d, ctx, envio);
    } catch (e) {
      // Otro trabajo del mismo envío cambió el estado antes: quien llega tarde no lo toca.
      if (!esTransicionInvalida(e)) throw e;
      return { envioId, estado: (await estadoActual(d, t, envioId)) ?? envio.estado, motivo: "en_curso" };
    }
  };
}

const edadMs = (d: DepsEnvio, envio: EnvioSireFila): number => ahoraDe(d).getTime() - envio.creadoEn.getTime();

/** Deja el envío `en_proceso` con la próxima consulta y la encola. */
async function seguirEnProceso(
  d: DepsEnvio,
  t: TrabajoEnCurso,
  envio: EnvioSireFila,
  o: { cod?: string | null; ticket?: string; espera?: number } = {},
): Promise<ResultadoConsulta> {
  const proxima = new Date(ahoraDe(d).getTime() + (o.espera ?? esperaPorAntiguedad(edadMs(d, envio))));
  await transicionar(d, t, {
    envioId: envio.id,
    hacia: "en_proceso",
    cod: o.cod ?? null,
    ...(o.ticket === undefined ? {} : { ticket: o.ticket }),
    proxima,
  });
  await encolarConsulta(d, t, envio, proxima);
  return { envioId: envio.id, estado: "en_proceso" };
}

/** D-21: `SIRE_ESCRITURA=off`. */
async function sinPuerto(d: DepsEnvio, t: TrabajoEnCurso, envio: EnvioSireFila): Promise<ResultadoConsulta> {
  const motivo = "escritura_apagada";
  if (envio.estado !== "en_proceso") return { envioId: envio.id, estado: envio.estado, motivo };
  if (edadMs(d, envio) >= TOPE_SEGUIMIENTO_MS) {
    const estado = await transicionar(d, t, { envioId: envio.id, hacia: "sin_respuesta" });
    return { envioId: envio.id, estado, motivo };
  }
  return { ...(await seguirEnProceso(d, t, envio)), motivo };
}

/** «Verificar en SUNAT» de un `incierto` (P-9, P-12, D-4, D-8, U-4). */
async function verificar(
  d: DepsEnvio,
  ctx: ContextoProcesador,
  envio: EnvioSireFila,
  conocidos: string[],
): Promise<ResultadoConsulta> {
  const t = ctx.trabajo;
  const sinCoincidencia = async (): Promise<ResultadoConsulta> => {
    const estado = await transicionar(d, t, { envioId: envio.id, hacia: "incierto" });
    return { envioId: envio.id, estado, coincidencia: false };
  };
  if (envio.operacion !== "reemplazar") return sinCoincidencia(); // P-12: nada con que emparejar
  if (envio.nomArchivo === null) throw new ErrorDatos();
  const puerto = d.sireEscritura!;
  let ticket: string | null;
  try {
    ticket = await ctx.conToken(async (token) => {
      const r = await puerto.buscarTicketPorArchivo(tokenDe(token), {
        periodo: envio.periodo,
        nomArchivoImportacion: envio.nomArchivo!,
        ...(conocidos.length === 0 ? {} : { excluirTickets: [...new Set(conocidos)] }),
      });
      return r?.numTicket ?? null;
    });
  } catch (e) {
    if (!(e instanceof ErrorPortalSire)) throw e;
    // U-4: varios desconocidos con el mismo nombre (o no se pudo revisar todo): no se afirma nada; se revisa en el portal.
    log(d, "warn", t, { evento: "envio_verificacion_ambigua", codigo: "ambiguo" });
    return { envioId: envio.id, estado: envio.estado, motivo: "ambiguo" };
  }
  if (ticket === null) return sinCoincidencia();
  // Coincidencia: se sigue el ticket; con más de 24 h, una consulta más a 5 min (D-19).
  return { ...(await seguirEnProceso(d, t, envio, { ticket })), coincidencia: true };
}

/** Consulta del ticket (seguimiento, «Consultar de nuevo»). */
async function seguir(d: DepsEnvio, ctx: ContextoProcesador, envio: EnvioSireFila): Promise<ResultadoConsulta> {
  const t = ctx.trabajo;
  const numTicket = envio.numTicket;
  if (numTicket === null) throw new ErrorDatos();
  const puerto = d.sireEscritura!;
  const leido = await ctx.conToken(async (token) => {
    const tok = tokenDe(token);
    const estado = await estadoDelTicket(() => puerto.consultarTicket(tok, { periodo: envio.periodo, numTicket }));
    if (estado.estado !== "con_errores") return { estado, reporte: null as Uint8Array | null, errores: [] };
    // P-8: el reporte se descarga (límites de zip-seguro) y se guarda; se muestran hasta 200 errores legibles.
    let reporte: Uint8Array | null = null;
    const errores: ErrorSunatEnvio[] = [];
    for (const r of estado.reportes.slice(0, MAX_REPORTES)) {
      const bytes = await puerto.descargarReporte(tok, { periodo: envio.periodo, numTicket, reporte: r });
      reporte ??= bytes;
      errores.push(...leerReporteErrores(bytes));
    }
    return { estado, reporte, errores: errores.slice(0, 200) };
  });

  const id = envio.id;
  switch (leido.estado.estado) {
    case "en_proceso": {
      // D-19: el tope de 24 h solo cuenta si el envío YA estaba en proceso (una salida manual consulta una vez más a 5 min).
      if (envio.estado === "en_proceso" && edadMs(d, envio) >= TOPE_SEGUIMIENTO_MS) {
        const estado = await transicionar(d, t, { envioId: id, hacia: "sin_respuesta", cod: leido.estado.codigo });
        return { envioId: id, estado };
      }
      const espera = envio.estado === "en_proceso" ? undefined : edadMs(d, envio) >= TOPE_SEGUIMIENTO_MS ? 5 * MIN : undefined;
      return seguirEnProceso(d, t, envio, { cod: leido.estado.codigo, ...(espera === undefined ? {} : { espera }) });
    }
    // T21b (D-32): el código final también se guarda (04/06, 03 o el desconocido legible) para distinguir 04 de 06 en el detalle;
    // sin código se conserva el anterior (`coalesce` de la función de BD).
    case "sin_errores":
      return {
        envioId: id,
        estado: await transicionar(d, t, { envioId: id, hacia: "sin_errores", ...codDe(leido.estado) }),
      };
    case "con_errores": {
      if (leido.reporte !== null) await d.storage.guardar(rutaReporteEnvio(t.tenantId, envio.clienteId, id), leido.reporte);
      const estado = await transicionar(d, t, { envioId: id, hacia: "con_errores", cod: "03", errores: leido.errores });
      return { envioId: id, estado };
    }
    default: {
      log(d, "warn", t, {
        evento: "envio_estado_desconocido",
        codigo: "ilegible" in leido.estado ? "respuesta_ilegible" : "estado_desconocido",
      });
      const estado: EstadoEnvioSire = await transicionar(d, t, { envioId: id, hacia: "estado_desconocido", ...codDe(leido.estado) });
      return { envioId: id, estado };
    }
  }
}

/** Código de SUNAT de un estado final, solo si el puerto lo dio y cumple la gramática de `cod_estado_sunat` (T21b). */
function codDe(e: object): { cod?: string } {
  const codigo: unknown = "codigo" in e ? e.codigo : undefined;
  return typeof codigo === "string" && /^[0-9A-Za-z]{1,8}$/.test(codigo) ? { cod: codigo } : {};
}

/**
 * D-27 (R-6): lo que SUNAT responde al seguir el ticket y no se entiende (`ErrorPortalSire`: forma inesperada, HTML, código ausente,
 * nulo o numérico; `ErrorDatosSire`: el ticket ya no aparece) cuenta como código desconocido. Los transitorios, la credencial y los
 * errores de entrada (`ErrorDatos` propio) se propagan como siempre.
 */
async function estadoDelTicket(
  consultar: () => Promise<EstadoTicketSire>,
): Promise<EstadoTicketSire | { estado: "desconocido"; ilegible: true }> {
  try {
    return await consultar();
  } catch (e) {
    if (e instanceof ErrorPortalSire || e instanceof ErrorDatosSire) return { estado: "desconocido", ilegible: true };
    throw e;
  }
}
