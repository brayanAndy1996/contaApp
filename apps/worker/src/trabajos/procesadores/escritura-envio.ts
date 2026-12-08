// Secuencia común de las tres escrituras ante SUNAT (spec 032: reemplazar, aceptar, registrar preliminar; R-3, R-4, D-3, D-18,
// D-20). Como máximo una vez:
//  (1) lee el envío (`withTenant` corto). `subiendo` = el worker murió tras marcarlo: pasa a `incierto` sin llamar a SUNAT.
//      Otro estado que no sea `pendiente`: no se toca (el trabajo se repitió).
//  (2) interruptor (puerto ausente o bandera del estudio apagada → `cancelado` `escritura_apagada`) y la verificación propia de la
//      operación (`preparar`), todo antes del token; lo que falle antes de `subiendo` se propaga y 008 lo reintenta.
//  (3) dentro de `conToken`: interruptor otra vez y `pendiente → subiendo` en la MISMA transacción, confirmada antes de la petición;
//      luego la petición, sin transacción abierta. Si la caché renueva el token tras un 401 de la creación (nada salió), la
//      petición se repite una sola vez en esta misma ejecución.
//  (4) ticket → `en_proceso` y seguimiento a 5 s; `requiereNoDomiciliados` → final; 422 → `rechazado` con sus errores (todos
//      terminan el trabajo completado). Cualquier otro fallo ya en `subiendo` → `incierto`: `ErrorCredencial`/`ErrorDatos` se
//      propagan tal cual (008 marca la credencial, D-18); el resto lanza `ErrorEnvioIncierto` (el ejecutor no lo reintenta).
import { escrituraSireHabilitada, leerEnvio, transicionarEnvio, type EnvioSireFila, type TxEnvios } from "@contapp/db";
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorEnvioIncierto,
  ErrorEnvioRechazado,
  TokenRechazadoError,
  type SireEscritura,
  type TicketSire,
  type TokenSire,
} from "@contapp/sunat";
import type { z } from "zod";
import type { ContextoProcesador, Procesador, TrabajoEnCurso } from "../ejecutor.js";
import {
  ahoraDe,
  avisar,
  ctxBd,
  encolarConsulta,
  envioIdDe,
  erroresDeRechazo,
  estadoActual,
  esTransicionInvalida,
  leerEnvioDelTrabajo,
  log,
  PRIMERA_CONSULTA_MS,
  tokenDe,
  transicionar,
  transicionarEnTx,
  type DepsEnvio,
} from "./envios-comun.js";

/** Lo que la operación prepara antes del token: o un motivo de cancelación, o la llamada al puerto. */
export type Preparado =
  | { cancelar: string }
  | { llamar: (puerto: SireEscritura, token: TokenSire) => Promise<TicketSire | { requiereNoDomiciliados: true }> };

export interface OperacionEscritura {
  operacion: EnvioSireFila["operacion"];
  parametros: z.ZodType<{ envioId: string }>;
  /** Lectura y verificación propias dentro de la transacción de lectura (sin IO externo). */
  verificar(tx: TxEnvios, envio: EnvioSireFila, t: TrabajoEnCurso): Promise<{ cancelar: string } | { seguir: unknown }>;
  /** Fuera de toda transacción (p. ej. releer el ZIP del almacenamiento); su fallo se propaga con el envío `pendiente`. */
  preparar(dato: unknown, envio: EnvioSireFila, t: TrabajoEnCurso): Promise<Preparado>;
}

export interface ResultadoEnvio {
  envioId: string;
  estado: string;
  motivo?: string;
}

type Marca = { tipo: "subiendo" } | { tipo: "cancelado" } | { tipo: "perdida" };

export function procesadorEscritura(d: DepsEnvio, op: OperacionEscritura): Procesador {
  return async (ctx: ContextoProcesador): Promise<ResultadoEnvio> => {
    const t = ctx.trabajo;
    const envioId = envioIdDe(op.parametros, t.parametros);

    // (1) y (2): lectura, interruptor y verificación propia en una transacción corta.
    const leido = await d.db.withTenant(ctxBd(t), async (tx) => {
      const envio = await leerEnvioDelTrabajo(tx, t, envioId, op.operacion);
      if (envio.estado !== "pendiente") return { envio, fin: "estado" as const };
      if (d.sireEscritura === undefined || !(await escrituraSireHabilitada(tx)))
        return { envio, fin: "escritura_apagada" as const };
      const v = await op.verificar(tx, envio, t);
      return "cancelar" in v ? { envio, fin: v.cancelar } : { envio, fin: null, dato: v.seguir };
    });
    const { envio } = leido;
    if (leido.fin === "estado") {
      if (envio.estado !== "subiendo") return { envioId, estado: envio.estado, motivo: "sin_cambios" };
      // D-26: un fallo de BD aquí se propaga (008 reintenta o termina en error; el trigger de 0106 lo deja `incierto`).
      await aIncierto(d, t, envioId);
      throw new ErrorEnvioIncierto();
    }
    if (leido.fin !== null) return cancelar(d, t, envioId, leido.fin);

    const preparado = await op.preparar(leido.dato, envio, t);
    if ("cancelar" in preparado) return cancelar(d, t, envioId, preparado.cancelar);

    // (3) Interruptor otra vez y `subiendo`, justo antes de la petición.
    let marca: Marca | null = null;
    let renovado = false;
    let respuesta: TicketSire | { requiereNoDomiciliados: true } | null = null;
    try {
      respuesta = await ctx.conToken(async (token) => {
        if (marca === null) {
          marca = await marcarSubiendo(d, t, envioId);
          if (marca.tipo !== "subiendo") return null;
        } else if (marca.tipo !== "subiendo" || !renovado) {
          return null; // no debería pasar: la caché solo repite tras un 401
        }
        const puerto = d.sireEscritura;
        if (puerto === undefined) throw new ErrorEnvioIncierto();
        try {
          return await preparado.llamar(puerto, tokenDe(token));
        } catch (e) {
          // 401 de la creación: SUNAT no recibió nada; la caché renueva el token y repite una sola vez (CA-7).
          if (e instanceof TokenRechazadoError && !renovado) renovado = true;
          else renovado = false;
          throw e;
        }
      });
    } catch (e) {
      const m = marca as Marca | null;
      if (m === null || m.tipo !== "subiendo") throw e; // antes de `subiendo`: 008 decide (el envío sigue `pendiente`)
      return trasFallo(d, t, envioId, e);
    }
    const m = marca as Marca | null;
    if (m === null || m.tipo === "cancelado") return { envioId, estado: "cancelado", motivo: "escritura_apagada" };
    if (m.tipo === "perdida" || respuesta === null) {
      return { envioId, estado: (await estadoActual(d, t, envioId)) ?? envio.estado, motivo: "en_curso" };
    }

    // (4) Respuesta de SUNAT.
    if ("requiereNoDomiciliados" in respuesta) {
      const estado = await transicionar(d, t, { envioId, hacia: "requiere_no_domiciliados" });
      return { envioId, estado, motivo: "no_domiciliados" };
    }
    const proxima = new Date(ahoraDe(d).getTime() + PRIMERA_CONSULTA_MS);
    try {
      await transicionar(d, t, { envioId, hacia: "en_proceso", ticket: respuesta.numTicket, proxima });
    } catch (e) {
      // Otra ejecución lo dio por `incierto` mientras subíamos (arriendo vencido): este ticket es la coincidencia (D-3).
      const ahora = esTransicionInvalida(e) ? await estadoActual(d, t, envioId).catch(() => null) : null;
      const recuperado =
        ahora === "incierto" &&
        (await transicionar(d, t, { envioId, hacia: "en_proceso", ticket: respuesta.numTicket, proxima }).then(
          () => true,
          () => false,
        ));
      if (!recuperado) {
        // El ticket existe pero no se pudo guardar: se trata como incierto («Verificar» lo empareja por nombre). Si tampoco se
        // puede guardar el `incierto`, el fallo se propaga (D-26: el trigger de 0106 lo deja `incierto` cuando el trabajo termina).
        await aIncierto(d, t, envioId);
        throw new ErrorEnvioIncierto();
      }
    }
    await encolarConsulta(d, t, envio, proxima);
    return { envioId, estado: "en_proceso" };
  };
}

/**
 * `subiendo → incierto`, solo si sigue `subiendo` (si otra ejecución ya lo dejó `incierto`, un `incierto → incierto` lo marcaría
 * «verificado sin coincidencia» y habilitaría «Reenviar» sin verificar, D-4).
 */
async function aIncierto(d: DepsEnvio, t: TrabajoEnCurso, envioId: string): Promise<void> {
  await d.db.withTenant(ctxBd(t), async (tx) => {
    const actual = await leerEnvio(tx, envioId);
    if (actual?.estado === "subiendo") await transicionarEnvio(tx, { envioId, hacia: "incierto" });
  });
}

/** Interruptor y `pendiente → subiendo` (o `cancelado`) en una sola transacción. Perder la carrera con otro trabajo = `perdida`. */
async function marcarSubiendo(d: DepsEnvio, t: TrabajoEnCurso, envioId: string): Promise<Marca> {
  try {
    const r = await d.db.withTenant(ctxBd(t), async (tx) => {
      if (d.sireEscritura === undefined || !(await escrituraSireHabilitada(tx))) {
        const { destinatarios } = await transicionarEnTx(d, tx, { envioId, hacia: "cancelado" });
        return { marca: { tipo: "cancelado" } as const, destinatarios };
      }
      await transicionarEnvio(tx, { envioId, hacia: "subiendo" });
      return { marca: { tipo: "subiendo" } as const, destinatarios: [] };
    });
    await avisar(d, t, r.destinatarios);
    return r.marca;
  } catch (e) {
    if (esTransicionInvalida(e)) return { tipo: "perdida" };
    throw e;
  }
}

async function cancelar(d: DepsEnvio, t: TrabajoEnCurso, envioId: string, motivo: string): Promise<ResultadoEnvio> {
  try {
    const estado = await transicionar(d, t, { envioId, hacia: "cancelado" });
    log(d, "info", t, { evento: "envio_cancelado", codigo: motivo });
    return { envioId, estado, motivo };
  } catch (e) {
    if (!esTransicionInvalida(e)) throw e;
    return { envioId, estado: (await estadoActual(d, t, envioId)) ?? "desconocido", motivo: "en_curso" };
  }
}

/** Fallo ya en `subiendo` (la petición pudo salir). */
async function trasFallo(d: DepsEnvio, t: TrabajoEnCurso, envioId: string, e: unknown): Promise<ResultadoEnvio> {
  if (e instanceof ErrorEnvioRechazado) {
    const errores = erroresDeRechazo(e.errores);
    try {
      const estado = await transicionar(d, t, { envioId, hacia: "rechazado", errores });
      return { envioId, estado };
    } catch {
      // sin poder guardar el rechazo no se afirma nada: incierto
    }
  }
  try {
    await aIncierto(d, t, envioId);
  } catch (bd) {
    // D-26: no se descarta en silencio; el trabajo termina con este fallo y el trigger de 0106 deja el envío `incierto`.
    log(d, "warn", t, { evento: "envio_incierto_no_guardado", codigo: "bd" });
    throw bd;
  }
  log(d, "warn", t, { evento: "envio_incierto", codigo: "corte_tras_subir" });
  if (e instanceof ErrorCredencial && !(e instanceof ErrorEnvioRechazado)) throw e;
  if (e instanceof ErrorDatos && !(e instanceof ErrorEnvioRechazado)) throw e;
  throw new ErrorEnvioIncierto();
}
