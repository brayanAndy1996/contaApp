// Procesador `sol.buzon.revisar` (spec 023, plan «Worker»; D-1, D-3, D-7, D-9, D-10, P-1, P-4, P-5, P-8; CA-3, CA-4, CA-6, CA-7,
// CA-11). Captura los METADATOS del buzón SOL del cliente. Solo abre mensajes con la casilla «Activar buzón» del cliente (075, (6)).
//  (1) `withTenant` corto: credencial SOL, estado de captura (`cursor_pendiente`, `sincronizado_en`), el reloj de la BD, con
//      el que se decide el aviso y la fecha de un mensaje ilegible (H-023-2-4, H-023-2-5), y la autorización de lectura
//      completa (075 D-4), que viaja como `lecturaCompleta: true` en el listado.
//  (2) Descifrado auditado, UNA vez por trabajo (003).
//  (3) Páginas del portal SIN transacción abierta (008 D6), con `limite` ≤ TOPE_MENSAJES_CAPTURA (así un corte a mitad de
//      página nunca cae en la primera), siempre desde la primera: `planificarCaptura` decide qué es nuevo, qué se actualiza y
//      dónde termina (el primer conocido termina, salvo relleno: captura anterior cortada o cliente aún sin sincronizar,
//      P-5, H-023-2-1). Los ids ya vistos en esta captura se saltan (paginación corrida, H-023-2-2) y solo las páginas con
//      nuevos cuentan para `MAX_PAGINAS_CAPTURA` (H-023-2-3); todas cuentan para `MAX_PAGINAS_LECTURA` y una página sin
//      mensajes utilizables con `siguiente` corta (T25 R-1): la captura siempre termina.
//  (4) Antes del primer mensaje nuevo de un cliente ya sincronizado, la marca de relleno en BD (`cursor_pendiente`): si el
//      proceso muere a mitad, la captura siguiente no se detiene en lo que esta alcanzó a guardar (H-023-2-1).
//      Cada mensaje nuevo en su propia transacción con el trabajo en el contexto: clasificación del dominio, fecha con
//      `fechaMensaje`, `avisado` con `debeAvisar` y el reloj de la BD, INSERT ... ON CONFLICT DO NOTHING (si otra captura lo insertó, no cuenta ni avisa); tras el commit, el
//      aviso en vivo a quien recibió la notificación (017). Los conocidos de cada página se actualizan en un solo lote.
//  (5) Al final, el estado: `ultima_captura_en`, `cursor_pendiente` y, si llegó al final, `sincronizado_en` (el que ya tenía el
//      cliente se conserva). Si el portal o la BD fallan a mitad, lo confirmado queda y se guarda la página que falló como
//      `cursor_pendiente` para que la siguiente captura continúe sin huecos (P-4); el error sigue al ejecutor (008).
//  (6) 075 (D-4, D-5, P-3, P-4): si la captura terminó bien y el cliente está autorizado, en la MISMA sesión del portal (antes
//      del `finally` que la cierra: un ingreso y un «Salir») abre hasta TOPE_APERTURAS_REVISION mensajes sin contenido, los más
//      recientes primero. Antes de cada uno vuelve a leer la autorización (si se apagó, el lote termina). Fallo limpio del
//      adaptador (`ErrorDatos`, `no_leido`: la sesión sigue) o de storage/BD propio ⇒ sigue con el siguiente; otro error del
//      adaptador cerró su sesión (otra llamada sería otro login) ⇒ el lote se detiene. Todo fallo del adaptador salvo los de
//      credencial o cuenta (afectan a todos los mensajes) deja el mensaje marcado (`apertura_auto_fallida_en`): un ENFRIAMIENTO
//      de HORAS_ENFRIAMIENTO_APERTURA (D-5, enmienda T14 r2): no es candidato hasta entonces y después vuelve detrás de los
//      nunca fallidos, así un transitorio se reintenta al día siguiente y un mensaje «veneno» no encabeza todas las revisiones
//      (T14-3); de storage/BD, solo el determinista. También cortan MS_APERTURAS_REVISION y una pausa del portal que pase su
//      inactividad (MS_INACTIVIDAD_SESION_SOL: la sesión se habría cerrado sola y la apertura sería otro login, T14-b), ambos
//      con reloj monótono (`performance.now()`). Nunca tumba la revisión.
// `resultado` = {nuevos, criticos, avisados, actualizados, pendientes, aperturas, aperturasFallidas}: solo conteos (D-10).
import {
  actualizarConocidosBuzon,
  candidatosAperturaBuzon,
  conocidosBuzon,
  destinatariosNuevos,
  guardarEstadoCapturaBuzon,
  insertarMensajeBuzon,
  leerEstadoBuzon,
  leerIdSunatBuzon,
  leerLecturaCompleta,
  leerMensajeBuzon,
  marcarAperturaFallidaBuzon,
  marcarRellenoBuzon,
  relojBdBuzon,
  type ContappDb,
} from "@contapp/db";
import {
  CURSOR_RELLENO,
  MS_APERTURAS_REVISION,
  TOPE_APERTURAS_REVISION,
  TOPE_MENSAJES_CAPTURA,
  clasificarMensaje,
  debeAvisar,
  extraerNumeroDocumento,
  fechaMensaje,
  idSunatValido,
  planificarCaptura,
  sanearTextoPortal,
  type MensajeListado,
  type PaginaListado,
} from "@contapp/domain";
import { SOL_BUZON_REVISAR } from "@contapp/queue";
import type { StorageProvider } from "@contapp/storage";
import { ErrorDatos, ErrorPortal, ErrorSunat, type CredencialSol, type SolPortal } from "@contapp/sunat";
import { MS_INACTIVIDAD_SESION_SOL } from "@contapp/sunat-sol";
import type { ServicioCredenciales } from "../../credenciales/descifrar-credencial.js";
import type { Procesador, TrabajoEnCurso } from "../ejecutor.js";
import { camposTrabajo, registrar, type LoggerTrabajos, type Notificador } from "../registro.js";
import { obtenerYGuardarMensaje } from "./apertura-buzon.js";
import { cerrarSesionSol, descifrarCredencialSol, ubicarCredencialSol } from "./credencial-sol.js";

export interface DepsRevisarBuzon {
  db: Pick<ContappDb, "withTenant">;
  servicio: ServicioCredenciales;
  solPortal: SolPortal;
  /** 017: aviso en vivo tras el commit de cada mensaje crítico avisado. Opcional. */
  notificador?: Notificador;
  /** Tope de páginas leídas por captura (T25 R-1); por omisión `MAX_PAGINAS_LECTURA` del dominio. */
  maxPaginasLectura?: number;
  /**
   * 075: donde las aperturas automáticas guardan contenido y adjuntos (el mismo storage del botón). Sin él la revisión solo
   * captura (así la cablean las pruebas de captura); `iniciarTrabajos` siempre lo pasa.
   */
  storage?: StorageProvider;
  /** 075: registro de los fallos de las aperturas (solo códigos y conteos). Sin logger no se registran. */
  logger?: LoggerTrabajos;
}

export interface ResultadoRevisarBuzon {
  nuevos: number;
  criticos: number;
  avisados: number;
  actualizados: number;
  pendientes: boolean;
  /** 075: mensajes abiertos y guardados por la revisión. */
  aperturas: number;
  /** 075: aperturas que fallaron (la revisión igual termina bien). */
  aperturasFallidas: number;
}

/** Tamaño de página que se pide al portal (≤ TOPE_MENSAJES_CAPTURA, aviso de T8). */
export const LIMITE_PAGINA_BUZON = TOPE_MENSAJES_CAPTURA;

/** Topes de las columnas de `buzon_mensaje` (0054). */
const LARGO_ASUNTO = 500;
const LARGO_REMITENTE = 200;
const LARGO_CODIGO_TIPO = 32;

const cortar = (texto: string, largo: number): string =>
  Array.from(texto).slice(0, largo).join("");

/** Tope de `buzon_mensaje.adjuntos_declarados` (`smallint`). */
const MAX_ADJUNTOS_DECLARADOS = 32_767;

/**
 * (046 T14-2) Adjuntos declarados: el conteo del portal (SOL real lo da sin nombres) si es un entero posible; si no, o si falta,
 * los adjuntos con nombre del listado. Nunca menos que los que traen nombre.
 */
function adjuntosDeclaradosDe(m: { adjuntos: readonly unknown[]; adjuntosDeclarados?: number }): number {
  const n = m.adjuntosDeclarados;
  const declarado = Number.isSafeInteger(n) && n !== undefined && n >= 0 && n <= MAX_ADJUNTOS_DECLARADOS ? n : 0;
  return Math.min(Math.max(declarado, m.adjuntos.length), MAX_ADJUNTOS_DECLARADOS);
}

function codigoTipoDe(c: string | null): string | null {
  if (c === null) return null;
  const v = c.trim();
  return v.length === 0 || v.length > LARGO_CODIGO_TIPO ? null : v;
}

/**
 * H-023-1-4: id, asunto, remitente y código de tipo sin NUL ni controles (PostgreSQL no admite NUL en `text`), ANTES de buscar
 * conocidos, planificar y clasificar: así un mensaje así no tumba la captura ni deja sin capturar lo más antiguo. Un mensaje cuyo
 * id queda vacío o pasa de 64 caracteres no se puede guardar (CHECK de 0054) y se descarta.
 */
function sanearPagina(p: PaginaListado): PaginaListado {
  const mensajes: MensajeListado[] = [];
  for (const m of p.mensajes) {
    const idSunat = sanearTextoPortal(m.idSunat);
    if (!idSunatValido(idSunat)) continue;
    mensajes.push({
      ...m,
      idSunat,
      asunto: sanearTextoPortal(m.asunto),
      remitente: sanearTextoPortal(m.remitente),
      codigoTipo: m.codigoTipo === null ? null : sanearTextoPortal(m.codigoTipo),
    });
  }
  return { ...p, mensajes };
}

export function revisarBuzon(d: DepsRevisarBuzon): Procesador {
  return async ({ trabajo: t }) => {
    if (!SOL_BUZON_REVISAR.parametros.safeParse(t.parametros).success)
      throw new ErrorDatos(); // sin repetir lo recibido
    const ctx = { tenantId: t.tenantId, trabajoId: t.id };

    // (1) Credencial, estado de captura, reloj de la BD y autorización de lectura completa (075).
    const { credencialId, estado, ahora, autorizada } = await d.db.withTenant(
      ctx,
      async (tx) => ({
        credencialId: await ubicarCredencialSol(tx, t.clienteId),
        estado: await leerEstadoBuzon(tx, t.clienteId),
        ahora: await relojBdBuzon(tx),
        autorizada: (await leerLecturaCompleta(tx, t.clienteId))?.activa === true,
      }),
    );
    // (2) Una sola vez por trabajo.
    const cred = await descifrarCredencialSol(d, t, credencialId);

    // 046 (CA-7): la sesión del portal se cierra siempre, con la misma credencial de las lecturas y tras la última.
    try {
      const cursorPendiente = estado?.cursorPendiente ?? null;
      const sincronizadoEn = estado?.sincronizadoEn ?? null;
      const r: ResultadoRevisarBuzon = {
        nuevos: 0,
        criticos: 0,
        avisados: 0,
        actualizados: 0,
        pendientes: false,
        aperturas: 0,
        aperturasFallidas: 0,
      };

      const guardarNuevo = async (m: MensajeListado): Promise<void> => {
        const c = clasificarMensaje({
          codigoTipo: m.codigoTipo,
          asunto: m.asunto,
        });
        const fecha = fechaMensaje(m.fecha, ahora);
        const avisado = debeAvisar({
          critico: c.critico,
          fecha,
          sincronizadoEn,
          ahora,
        });
        const { insertado, destinatarios } = await d.db.withTenant(
          ctx,
          async (tx) => {
            const fila = await insertarMensajeBuzon(tx, {
              clienteId: t.clienteId,
              idSunat: m.idSunat,
              asunto: cortar(m.asunto, LARGO_ASUNTO),
              remitente: cortar(m.remitente, LARGO_REMITENTE),
              fecha,
              codigoTipo: codigoTipoDe(m.codigoTipo),
              categoria: c.categoria,
              critico: c.critico,
              motivoCritico: c.motivo,
              versionCatalogo: c.versionCatalogo,
              avisado,
              leidoEnSunat: m.leidoEnSunat,
              adjuntosDeclarados: adjuntosDeclaradosDe(m),
              numeroDocumento: extraerNumeroDocumento(m.asunto),
            });
            return {
              insertado: fila !== null,
              // La notificación la guarda el trigger de 0056 en esta transacción; solo se lee si hay a quién avisar en vivo.
              destinatarios:
                fila !== null && avisado && d.notificador !== undefined
                  ? await destinatariosNuevos(tx)
                  : [],
            };
          },
        );
        if (!insertado) return; // otra captura lo guardó (y avisó) antes
        r.nuevos += 1;
        if (c.critico) r.criticos += 1;
        if (avisado) r.avisados += 1;
        const notificador = d.notificador;
        if (notificador !== undefined && destinatarios.length > 0)
          void Promise.resolve()
            .then(() => notificador.avisar(t.tenantId, destinatarios))
            .catch(() => undefined);
      };

      let cursor: string | null = null;
      let acumulados = 0;
      /** Páginas con algún nuevo (las que cuentan para MAX_PAGINAS_CAPTURA). */
      let paginas = 0;
      /** Páginas leídas y procesadas, cuenten o no. */
      let leidas = 0;
      const vistos = new Set<string>();
      // Sin sincronizar, o con un relleno pendiente, una muerte a mitad ya deja la captura siguiente en relleno.
      let marcado = cursorPendiente !== null || sincronizadoEn === null;
      let fin: { cursorPendiente: string | null; sincronizado: boolean };
      /** Fin de la última llamada al portal, en reloj monótono (la sesión SOL cuenta su inactividad desde ahí). */
      let ultimaLlamadaPortal = monotono();
      try {
        for (;;) {
          // (3) Sin transacción abierta.
          const pagina = sanearPagina(
            await d.solPortal.listarMensajes(cred, {
              cursor,
              limite: LIMITE_PAGINA_BUZON,
              ...(autorizada ? { lecturaCompleta: true } : {}),
            }),
          );
          ultimaLlamadaPortal = monotono();
          const conocidos = await d.db.withTenant(ctx, (tx) =>
            conocidosBuzon(
              tx,
              t.clienteId,
              pagina.mensajes.map((m) => m.idSunat),
            ),
          );
          const plan = planificarCaptura(
            {
              cursorPendiente,
              cursorActual: cursor,
              nuevosAcumulados: acumulados,
              paginasLeidas: paginas,
              leidas,
              ...(d.maxPaginasLectura !== undefined
                ? { maxPaginasLectura: d.maxPaginasLectura }
                : {}),
              sincronizado: sincronizadoEn !== null,
              vistos,
            },
            pagina,
            new Set(conocidos.keys()),
          );
          // (4) Los conocidos de la página: leído en SUNAT y última captura, en un lote (los ya vistos en esta captura, no).
          const actualizar = pagina.mensajes.filter((m) => {
            if (!conocidos.has(m.idSunat) || vistos.has(m.idSunat)) return false;
            vistos.add(m.idSunat);
            return true;
          });
          for (const m of pagina.mensajes) vistos.add(m.idSunat);
          if (actualizar.length > 0)
            r.actualizados += await d.db.withTenant(ctx, (tx) =>
              actualizarConocidosBuzon(
                tx,
                t.clienteId,
                actualizar.map((m) => ({
                  idSunat: m.idSunat,
                  leidoEnSunat: m.leidoEnSunat,
                })),
              ),
            );
          if (plan.nuevos.length > 0 && !marcado) {
            await d.db.withTenant(ctx, (tx) =>
              marcarRellenoBuzon(tx, t.clienteId, CURSOR_RELLENO),
            );
            marcado = true;
          }
          for (const m of plan.nuevos) await guardarNuevo(m);
          acumulados += plan.nuevos.length;
          if (plan.nuevos.length > 0) paginas += 1;
          leidas += 1;
          if (plan.terminada) {
            fin = {
              cursorPendiente: plan.sincronizado ? null : plan.siguienteCursor,
              sincronizado: plan.sincronizado,
            };
            break;
          }
          cursor = plan.siguienteCursor;
        }
      } catch (e) {
        // P-4: lo confirmado queda; la captura siguiente rellena (sin huecos). Mejor esfuerzo: si el proceso muere aquí, la
        // marca de relleno previa (4) o el cliente sin sincronizar ya lo garantizan.
        const pendiente = cursor ?? cursorPendiente ?? CURSOR_RELLENO;
        if (leidas > 0)
          await d.db
            .withTenant(ctx, (tx) =>
              guardarEstadoCapturaBuzon(tx, t.clienteId, {
                cursorPendiente: pendiente,
                sincronizado: false,
              }),
            )
            .catch(() => undefined);
        throw e;
      }

      // (5) Estado de la captura.
      await d.db.withTenant(ctx, (tx) =>
        guardarEstadoCapturaBuzon(tx, t.clienteId, fin),
      );
      r.pendientes = fin.cursorPendiente !== null;

      // (6) 075: aperturas en la misma sesión, antes del «Salir».
      const storage = d.storage;
      if (autorizada && storage !== undefined) {
        const a = await abrirPendientes({ ...d, storage }, t, cred, ultimaLlamadaPortal);
        r.aperturas = a.aperturas;
        r.aperturasFallidas = a.fallidas;
      }
      return r;
    } finally {
      await cerrarSesionSol(d.solPortal, cred);
    }
  };
}

/**
 * Reloj monótono del worker (T14 r2): el adaptador cierra su sesión con `setTimeout`, que no sigue al reloj de pared; un ajuste
 * de NTP no debe hacer creer que pasó menos tiempo.
 */
const monotono = (): number => performance.now();

/** 075 D-5: por qué terminó el lote de aperturas (solo para el log). */
type CorteLote = "sin_candidatos" | "completo" | "desautorizada" | "tiempo" | "inactividad" | "sesion" | "candidatos";

/**
 * Margen antes de MS_INACTIVIDAD_SESION_SOL: una apertura que empieza tan cerca del cierre por inactividad del adaptador podría
 * encontrar la sesión ya cerrada (y abrir otra).
 */
const MARGEN_INACTIVIDAD_MS = 5_000;

/** Detalle literal de un `ErrorPortal` del adaptador (p. ej. `no_leido`); nunca un texto libre. */
function detallePortal(e: unknown): string | null {
  if (!(e instanceof ErrorPortal)) return null;
  const v = (e as { detalle?: unknown }).detalle;
  return typeof v === "string" && /^[a-z_]{1,40}$/.test(v) ? v : null;
}

/** Fallo del adaptador que deja viva su sesión (`sol-portal.playwright.ts`): `ErrorDatos` y `no_leido`. */
const esFalloLimpio = (e: unknown): boolean =>
  e instanceof ErrorDatos || detallePortal(e) === "no_leido";

/** Fallo propio (storage/BD) que se repetiría igual: el mensaje se marca y no se reintenta solo (queda el botón). */
const DETALLES_DETERMINISTAS = new Set(["formato", "buzon_demasiado_grande"]);
const esFalloDeterminista = (e: unknown): boolean =>
  e instanceof ErrorDatos ||
  DETALLES_DETERMINISTAS.has(detallePortal(e) ?? "") ||
  (e instanceof ErrorSunat && e.codigo === ("marcado_por_sunat" as ErrorSunat["codigo"]));

/**
 * Fallos del adaptador que no son de ESE mensaje sino de la credencial o de la cuenta (afectan a todos): no se marcan, para que
 * la revisión siguiente lo intente con la credencial corregida. `no_disponible`: la puerta o el adaptador aún cerrados.
 */
const DETALLES_DE_CUENTA = new Set(["captcha", "mfa_obligatorio", "perfil_insuficiente", "no_disponible"]);
const esFalloDeCredencial = (e: unknown): boolean =>
  (e instanceof ErrorSunat && e.clase === "credencial") || DETALLES_DE_CUENTA.has(detallePortal(e) ?? "");

/**
 * T14-3 (decisión del orquestador): en una apertura automática se marca el mensaje ante cualquier fallo del adaptador salvo los
 * de credencial o cuenta (si no, un fallo que se repite en ese mensaje bloquearía el lote en todas las revisiones); ante un
 * fallo propio de storage/BD, solo si es determinista.
 */
const debeMarcar = (e: unknown, fase: "portal" | "guardado"): boolean =>
  fase === "portal" ? !esFalloDeCredencial(e) : esFalloDeterminista(e);

/** Código para el log: el de `ErrorSunat` (literal) o uno fijo; nunca el mensaje del error. */
const codigoDe = (e: unknown): string =>
  e instanceof ErrorSunat ? e.codigo : "desconocido";

/**
 * (6) 075 D-4/D-5: aperturas automáticas de una revisión autorizada, con la credencial (y la sesión) de la captura. Nunca lanza.
 */
async function abrirPendientes(
  d: DepsRevisarBuzon & { storage: StorageProvider },
  t: TrabajoEnCurso,
  cred: CredencialSol,
  ultimaLlamadaPortal: number,
): Promise<{ aperturas: number; fallidas: number }> {
  const ctx = { tenantId: t.tenantId, trabajoId: t.id };
  const cuenta = { aperturas: 0, fallidas: 0 };
  const inicio = monotono();
  const registrarFallo = (e: unknown, fase: "portal" | "guardado", marcado: boolean): void => {
    if (d.logger === undefined) return;
    const detalle = fase === "portal" ? detallePortal(e) : null;
    registrar(d.logger, "warn", {
      evento: "buzon.apertura_fallida",
      ...camposTrabajo(t),
      codigo: codigoDe(e),
      fase,
      marcado,
      ...(detalle !== null ? { detalle } : {}),
    });
  };
  let corte: CorteLote = "completo";
  let candidatos: { id: string }[];
  try {
    candidatos = await d.db.withTenant(ctx, (tx) =>
      // Enfriamiento por omisión del repositorio: HORAS_ENFRIAMIENTO_APERTURA_BD (= HORAS_ENFRIAMIENTO_APERTURA del dominio).
      candidatosAperturaBuzon(tx, t.clienteId, TOPE_APERTURAS_REVISION),
    );
  } catch (e) {
    candidatos = [];
    corte = "candidatos";
    registrarFallo(e, "guardado", false);
  }
  if (candidatos.length === 0 && corte === "completo") corte = "sin_candidatos";

  for (const { id: mensajeId } of candidatos) {
    if (monotono() - inicio > MS_APERTURAS_REVISION) {
      corte = "tiempo";
      break;
    }
    // La autorización se vuelve a leer antes de cada apertura (si se apagó, el lote termina) y el mensaje sigue sin contenido.
    let actual: { autorizada: boolean; idSunat: string | null };
    try {
      actual = await d.db.withTenant(ctx, async (tx) => {
        const lectura = await leerLecturaCompleta(tx, t.clienteId);
        if (lectura?.activa !== true) return { autorizada: false, idSunat: null };
        const m = await leerMensajeBuzon(tx, t.clienteId, mensajeId);
        if (m === null || m.contenidoRuta !== null) return { autorizada: true, idSunat: null };
        return { autorizada: true, idSunat: await leerIdSunatBuzon(tx, t.clienteId, mensajeId) };
      });
    } catch (e) {
      // Sin poder confirmar la autorización no se abre nada más.
      registrarFallo(e, "guardado", false);
      corte = "desautorizada";
      break;
    }
    if (!actual.autorizada) {
      corte = "desautorizada";
      break;
    }
    if (actual.idSunat === null) continue; // ya obtenido por el botón, o ya no existe
    // T14-b: la sesión del adaptador se cierra sola tras MS_INACTIVIDAD_SESION_SOL sin uso; otra llamada sería otro login.
    if (monotono() - ultimaLlamadaPortal >= MS_INACTIVIDAD_SESION_SOL - MARGEN_INACTIVIDAD_MS) {
      corte = "inactividad";
      break;
    }

    const seguimiento: { portalRespondio: boolean; respondioEn?: number } = { portalRespondio: false };
    try {
      await obtenerYGuardarMensaje(
        d,
        t,
        cred,
        { mensajeId, idSunat: actual.idSunat },
        { lecturaCompleta: true, seguimiento },
      );
      ultimaLlamadaPortal = seguimiento.respondioEn ?? monotono();
      cuenta.aperturas += 1;
    } catch (e) {
      cuenta.fallidas += 1;
      const fase = seguimiento.portalRespondio ? "guardado" : "portal";
      // T14 r2: el reloj se reinicia solo si el adaptador seguro usó la sesión: respondió (fallo propio después) o `no_leido`
      // (lo decide dentro de la sesión). Un `ErrorDatos` puede ser previo a la sesión (`idSunat` no canónico, topes): no
      // reinicia (si fue dentro, cortar antes es lo prudente). Otro error cerró la sesión y corta el lote.
      if (seguimiento.respondioEn !== undefined) ultimaLlamadaPortal = seguimiento.respondioEn;
      else if (detallePortal(e) === "no_leido") ultimaLlamadaPortal = monotono();
      const marcar = debeMarcar(e, fase);
      let marcado = false;
      if (marcar)
        marcado = await d.db
          .withTenant(ctx, (tx) => marcarAperturaFallidaBuzon(tx, mensajeId))
          .then(
            () => true,
            () => false,
          );
      registrarFallo(e, fase, marcado);
      // Un error no limpio del adaptador cerró su sesión: otra llamada sería otro ingreso a SOL.
      if (fase === "portal" && !esFalloLimpio(e)) {
        corte = "sesion";
        break;
      }
    }
  }
  if (d.logger !== undefined)
    registrar(d.logger, "info", {
      evento: "buzon.aperturas",
      ...camposTrabajo(t),
      aperturas: cuenta.aperturas,
      fallidas: cuenta.fallidas,
      corte,
    });
  return cuenta;
}
