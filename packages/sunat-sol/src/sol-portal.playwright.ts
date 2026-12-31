// 046 · `SolPortal` real (buzón). Una sesión SOL por trabajo, atada al OBJETO `CredencialSol` que el worker descifra una vez:
// un login y un «Salir» por captura (`cerrarSesion`, que el procesador llama en `finally`). El listado sale de la respuesta
// JSON de `listNotiMenPag` que el visor ya pide (nunca del DOM), sin leer ningún mensaje (RF-126). `obtenerMensaje` (P-1 b)
// solo abre mensajes que el JSON de la sesión da por leídos, con UNA lectura autorizada por `codMensaje`; `marcaLeido` es
// siempre `false`. Sin reintentos: los hace la cola (008). Ningún error lleva causa ni valores.
// T11: un código visto con leídos (o bandejas) distintos en la sesión queda no leído en ella (H2); antes de abrir se vuelve
// a pedir su página para confirmar el leído en el JSON vigente (H3), y ningún permiso de lectura sobrevive a la llamada (H1).
// T11 r2: el código tiene una sola forma (canónica, R2-H1) y, antes de abrir, se recorren TODAS las páginas de las dos
// bandejas con la misma regla del listado (`decidirLeido`, R2-H2): nunca se decide con la primera aparición. Si una bandeja
// pasa del tope de páginas, `buzon_demasiado_grande` sin reintento (T14-1).
// T13 (corrida `leer` del 2026-12-10): el contenido sale del detalle real (`msjMensaje` + gendoc de su `url` si es usable);
// los adjuntos, solo como metadatos (`descargable: false`: `bajarArchivo` no se pide en 046); `updateLeido: true` en el
// detalle → `ErrorMarcadoSol` (ALERTA, motivo propio `marcado_por_sunat`: T14-3). `codUsuario`/`nombUsuario` del detalle nunca se leen.
// 075 (D-1) · Con `lecturaCompleta === true` (estricto, solo esa llamada) el estudio autorizó leer todo: se abre también un
// no leído, `updateLeido` no es alerta y `marcaLeido` es `!leidoAntes || updateLeido`. Las guardas del visor y el permiso de
// una sola lectura no cambian. Sin la opción, idéntico a 046 (CA-6).
import {
  ErrorDatos,
  ErrorSunat,
  type CredencialSol,
  type Declaracion621,
  type MensajeSol,
  type MetadatosMensajeSol,
  type PaginaMensajesSol,
  type SolPortal,
  type AdjuntoSol,
} from "@contapp/sunat";
import type { Page } from "playwright";
import { codificarCursor, decodificarCursor, posicionInicial, type PosicionBandeja, type PosicionCursor } from "./buzon/cursor.js";
import { lecturaCompletaPropia } from "./autorizacion.js";
import { canonizarCodigo, clasificarUrlContenido, esCodigoCanonico, leerDetalle, type FilaVisor, type PaginaVisor, type TipoMsj } from "./buzon/json.js";
import { decidirLeido, type InfoMensaje } from "./buzon/leido.js";
import { Visor, type Plazo } from "./buzon/visor.js";
import { crearDiagnostico, nombreClase, type PasoLectura } from "./diagnostico.js";
import { ErrorConfiguracionSol, ErrorMarcadoSol, ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import { exigirSinDebugPlaywright, vigilarMuerte, type PoolNavegador } from "./navegador.js";
import { botonExacto, resolverIntermedia } from "./pantallas.js";
import { abrirSesionSol, validarOpciones, type OpcionesSol, type SesionSol } from "./sesion.js";
import {
  AVISO_NO_LEIDOS,
  BANDEJAS,
  DATOS_CONTACTO,
  INDICADOR_LEIDO_CONFIRMADO,
  JSON_VISOR,
  MAX_BYTES_CONTENIDO,
  MAX_INTERMEDIAS_POR_SESION,
  PARAMETROS_VISOR,
  RUTAS_VISOR,
} from "./selectores.js";
import { MS_POR_PASO_SOL, MS_TOTAL_SOL } from "./sol-auth.playwright.js";

/** Presupuesto por omisión de cada llamada (login incluido, si lo hay). */
export const MS_TOTAL_CAPTURA_SOL = 180_000;
/** Tope por omisión de páginas del visor que aportan mensajes por llamada (las de navegación hasta el cursor no cuentan). */
export const MAX_PAGINAS_PORTAL_SOL = 20;
/** Tope de mensajes por llamada (023 P-5). */
export const MAX_MENSAJES_POR_LLAMADA = 200;
/** Una sesión sin uso se cierra sola (por si el worker muere antes de `cerrarSesion`). */
export const MS_INACTIVIDAD_SESION_SOL = 60_000;

export interface OpcionesPortalSol extends OpcionesSol {
  /** Presupuesto de cada llamada (`listarMensajes` u `obtenerMensaje`), login incluido. */
  msTotalCaptura: number;
  /** Páginas del visor que aportan mensajes por llamada. */
  maxPaginasPortal: number;
}

/** Sesión de un trabajo: login perezoso, visor perezoso, cola de llamadas y cierre idempotente. */
class Trabajo {
  private sesion: Promise<SesionSol> | null = null;
  visor: Visor | null = null;
  /** Leído en SUNAT de cada mensaje visto en el JSON de ESTA sesión (P-1), por código canónico. */
  readonly vistos = new Map<string, InfoMensaje>();
  /** Códigos (canónicos) ya abiertos en esta sesión: una sola lectura por código (P-1). */
  readonly abiertos = new Set<string>();
  cerrado = false;
  /** (T14-6) El renderer cayó, la página o el contexto se cerraron o el navegador se desconectó: la sesión no sirve más. */
  muerta = false;
  /** Se rechaza con `ErrorTransitorioSol("navegador")` cuando la sesión muere (siempre con `catch`: nunca queda huérfana). */
  readonly caida: Promise<never>;
  private morir: () => void = () => undefined;
  private dejarDeVigilar: (() => void) | null = null;
  private cola: Promise<unknown> = Promise.resolve();
  private pendientes = 0;
  private reloj: NodeJS.Timeout | undefined;
  private cierre: Promise<void> | null = null;

  constructor(
    private readonly abrir: () => Promise<SesionSol>,
    private readonly preparar: (s: SesionSol, t: Trabajo, plazo: Plazo) => Promise<Visor>,
    private readonly alInactivo: (t: Trabajo) => void,
  ) {
    this.caida = new Promise<never>((_r, rechazar) => {
      this.morir = () => {
        this.muerta = true;
        rechazar(new ErrorTransitorioSol("navegador"));
      };
    });
    this.caida.catch(() => undefined);
  }

  /** Corre `fn` cuando terminen las llamadas anteriores de esta sesión. */
  encolar<T>(fn: () => Promise<T>): Promise<T> {
    this.pendientes++;
    clearTimeout(this.reloj);
    const r = this.cola.then(fn, fn);
    this.cola = r.catch(() => undefined);
    void this.cola.then(() => {
      if (--this.pendientes === 0 && !this.cerrado) {
        this.reloj = setTimeout(() => this.alInactivo(this), MS_INACTIVIDAD_SESION_SOL);
        this.reloj.unref();
      }
    });
    return r;
  }

  /** Abre la sesión (una vez) y deja el visor listo para la llamada con plazo `plazo`. */
  async listo(plazo: Plazo): Promise<Visor> {
    if (this.cerrado) throw new ErrorTransitorioSol("navegador");
    this.sesion ??= this.abrir();
    const s = await this.sesion;
    this.dejarDeVigilar ??= vigilarMuerte(s.page, () => this.morir());
    if (this.cerrado || this.muerta) throw new ErrorTransitorioSol("navegador");
    if (this.visor === null) this.visor = await this.preparar(s, this, plazo);
    else this.visor.fijarPlazo(plazo);
    return this.visor;
  }

  /** «Salir» y cierre del contexto (también si el login aún está en curso). Idempotente; nunca lanza. */
  cerrar(): Promise<void> {
    this.cerrado = true;
    clearTimeout(this.reloj);
    this.dejarDeVigilar?.();
    this.visor?.revocarLecturas();
    return (this.cierre ??= (async () => {
      const s = await this.sesion?.catch(() => null);
      await s?.cerrar().catch(() => undefined);
    })());
  }

  /** Espera a que terminen las llamadas en curso (sin lanzar). */
  async desocupada(): Promise<void> {
    await this.cola.catch(() => undefined);
  }
}

/** Fila leída de una bandeja, con la página del visor donde está y su clave de orden (instante). */
interface Leida {
  fila: FilaVisor;
  tipoMsj: TipoMsj;
  pagina: number;
  clave: number;
}

interface LecturaBandeja {
  filas: Leida[];
  /** Se leyó hasta el final de la bandeja. */
  completa: boolean;
  /** Páginas que aportaron mensajes (o la última). */
  usadas: number;
}

export class PlaywrightSolPortal implements SolPortal {
  private readonly op: OpcionesPortalSol;
  private readonly trabajos = new WeakMap<CredencialSol, Trabajo>();

  constructor(
    private readonly pool: PoolNavegador,
    op: Partial<OpcionesPortalSol> = {},
  ) {
    exigirSinDebugPlaywright();
    this.op = {
      msPorPaso: op.msPorPaso ?? MS_POR_PASO_SOL,
      msTotal: op.msTotal ?? MS_TOTAL_SOL,
      msTotalCaptura: op.msTotalCaptura ?? MS_TOTAL_CAPTURA_SOL,
      maxPaginasPortal: op.maxPaginasPortal ?? MAX_PAGINAS_PORTAL_SOL,
      ...(op.urlInicio === undefined ? {} : { urlInicio: op.urlInicio }),
      ...(op.diagnostico === undefined ? {} : { diagnostico: op.diagnostico }),
    };
    validarOpciones(this.op);
    const { msTotalCaptura, maxPaginasPortal } = this.op;
    if (!Number.isFinite(msTotalCaptura) || msTotalCaptura <= 0) throw new ErrorConfiguracionSol("opciones");
    if (!Number.isInteger(maxPaginasPortal) || maxPaginasPortal < 1) throw new ErrorConfiguracionSol("opciones");
  }

  // ── Sesión por trabajo ─────────────────────────────────────────────────────────────────────────────────────────

  private trabajoDe(cred: CredencialSol): Trabajo {
    const previo = this.trabajos.get(cred);
    if (previo !== undefined && !previo.cerrado) return previo;
    const opSesion: OpcionesSol = {
      msPorPaso: this.op.msPorPaso,
      msTotal: this.op.msTotal,
      ...(this.op.urlInicio === undefined ? {} : { urlInicio: this.op.urlInicio }),
      ...(this.op.diagnostico === undefined ? {} : { diagnostico: this.op.diagnostico }),
    };
    const t = new Trabajo(
      () => abrirSesionSol(this.pool, cred, opSesion),
      (s, tr, plazo) => this.prepararVisor(s.page, tr, plazo),
      (tr) => {
        if (this.trabajos.get(cred) === tr) this.trabajos.delete(cred);
        void tr.cerrar();
      },
    );
    this.trabajos.set(cred, t);
    return t;
  }

  /**
   * Intermedias que aparecen DESPUÉS del menú estable (O-5): antes de cada acción en la página (opción del buzón, controles
   * del visor, «Salir»), si se ve una, se resuelve con su único botón permitido, con el tope de 045 (H12).
   */
  private async prepararVisor(page: Page, t: Trabajo, plazo: Plazo): Promise<Visor> {
    const ms = this.op.msPorPaso;
    const opciones = { times: MAX_INTERMEDIAS_POR_SESION };
    await page.addLocatorHandler(page.locator(DATOS_CONTACTO.iframe), () => resolverIntermedia(page, "datos_contacto", ms), opciones);
    await page.addLocatorHandler(
      botonExacto(page, AVISO_NO_LEIDOS.botonPermitido),
      () => resolverIntermedia(page, "aviso_no_leidos", ms),
      opciones,
    );
    return new Visor(page, ms, plazo, (p) => this.registrar(t, p));
  }

  /**
   * Recuerda el leído de cada fila validada (P-1). Regla única del listado y de `obtenerMensaje` (H2): un código que en la
   * sesión aparece con leídos distintos (misma página, otra página u otra bandeja) o en las dos bandejas queda NO leído
   * para el resto de la sesión, aparezca como aparezca después (falla cerrado: nunca se abre). Cada página validada pasa
   * por aquí (listado, búsqueda de «Abrir» y confirmación), fila por fila: la regla es `decidirLeido`, una sola.
   */
  private registrar(t: Trabajo, p: PaginaVisor): void {
    for (const f of p.filas) {
      // `leerListado` ya entrega la forma canónica (R2-H1); si algo no la tuviera, no se recuerda (nunca se abriría).
      const cod = canonizarCodigo(f.meta.idSunat);
      if (cod === null) continue;
      t.vistos.set(cod, decidirLeido(t.vistos.get(cod), { leido: f.meta.leidoEnSunat, tipoMsj: p.tipoMsj, pagina: p.pagina }));
    }
  }

  /**
   * Corre `fn` en la sesión de `cred` con el presupuesto `msTotalCaptura`. Si falla (salvo un error limpio que no deja el
   * visor a medias), la sesión se cierra con su «Salir»: la siguiente llamada abre otra.
   */
  private enSesion<T>(cred: CredencialSol, fn: (t: Trabajo, v: Visor) => Promise<T>): Promise<T> {
    const t = this.trabajoDe(cred);
    return t.encolar(async () => {
      const plazo: Plazo = { fin: Date.now() + this.op.msTotalCaptura };
      const tarea = (async () => fn(t, await t.listo(plazo)))();
      tarea.catch(() => undefined);
      let reloj: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([
          tarea,
          // T14-6: si el renderer cae (o la página, el contexto o el navegador mueren), la llamada falla en ese momento.
          t.caida,
          new Promise<never>((_r, rechazar) => {
            reloj = setTimeout(() => rechazar(new ErrorTransitorioSol("timeout")), this.op.msTotalCaptura);
          }),
        ]);
      } catch (e) {
        const limpio = e instanceof ErrorDatos || (e instanceof ErrorPortalSol && e.detalle === "no_leido");
        if (!limpio || t.muerta) {
          if (this.trabajos.get(cred) === t) this.trabajos.delete(cred);
          if (!t.muerta) await this.inventariarVisor(t, e);
          await t.cerrar();
        }
        // Con la sesión muerta, la navegación fallida del visor (`selector`/`pantalla_desconocida` por el renderer caído) es
        // del navegador, y también un error limpio (`ErrorDatos`, `no_leido`): quien llama los trata como «la sesión sigue» y
        // otra llamada sería otro ingreso (075 T14-a). El marcado (alerta) se conserva.
        const deNavegacion =
          limpio ||
          !(e instanceof ErrorSunat) ||
          e instanceof ErrorTransitorioSol ||
          (e instanceof ErrorPortalSol && ["selector", "pantalla_desconocida"].includes(e.detalle));
        if (t.muerta && deNavegacion) throw new ErrorTransitorioSol("navegador");
        throw e instanceof ErrorSunat ? e : new ErrorTransitorioSol("navegador");
      } finally {
        clearTimeout(reloj);
      }
    });
  }

  /**
   * (T13, solo con `diagnostico`) Si la navegación del visor falló (control, pestaña o respuesta que no llegó), antes del
   * «Salir»: un evento `inventario` seguro del frame del visor (rótulos conocidos o largos, nunca texto libre). Tope propio
   * (`INVENTARIO.ms`); nunca lanza.
   */
  private async inventariarVisor(t: Trabajo, e: unknown): Promise<void> {
    if (this.op.diagnostico === undefined || t.visor === null) return;
    const navegacion =
      (e instanceof ErrorPortalSol && ["selector", "pantalla_desconocida"].includes(e.detalle)) ||
      (e instanceof ErrorTransitorioSol && e.detalle === "timeout");
    if (!navegacion) return;
    const diag = crearDiagnostico(this.op.diagnostico);
    diag.fase = "menu";
    for (const ev of await t.visor.inventario()) diag.emitir(ev);
  }

  /** Cierra la sesión de ESTE objeto credencial («Salir» y contexto). Idempotente; sin sesión no hace nada; nunca lanza. */
  async cerrarSesion(credencial: CredencialSol): Promise<void> {
    const t = this.trabajos.get(credencial);
    if (t === undefined) return;
    this.trabajos.delete(credencial);
    await t.desocupada();
    await t.cerrar();
  }

  // ── Listado ────────────────────────────────────────────────────────────────────────────────────────────────────

  /** 075: `lecturaCompleta` no cambia el listado (nunca abre ni marca nada). */
  async listarMensajes(
    credencial: CredencialSol,
    opciones: { cursor: string | null; limite: number; lecturaCompleta?: boolean },
  ): Promise<PaginaMensajesSol> {
    const { cursor, limite } = opciones;
    if (typeof limite !== "number" || !Number.isInteger(limite) || limite < 1) throw new ErrorDatos();
    // El cursor se valida antes de tocar SUNAT.
    const pos = cursor === null ? posicionInicial() : decodificarCursor(cursor);
    const n = Math.min(limite, MAX_MENSAJES_POR_LLAMADA);
    return this.enSesion(credencial, (t, v) => this.listar(t, v, pos, n));
  }

  /**
   * Lee las dos bandejas desde el cursor y entrega hasta `n` mensajes, mezclados de la más reciente a la más antigua: así
   * «el primer conocido» de 023 sigue cortando bien con dos bandejas. Solo se entrega lo que ya es seguro: un mensaje no
   * sale si en una bandeja a medio leer puede quedar otro más reciente sin leer. Orden de lectura (T13): primero la bandeja
   * que el visor ya cargó al abrirse (notificaciones, `tipoMsj` 2), luego la otra (`BANDEJAS`).
   */
  private async listar(t: Trabajo, v: Visor, pos: PosicionCursor, n: number): Promise<PaginaMensajesSol> {
    const cap = this.op.maxPaginasPortal;
    const vistos = new Set<string>();
    const nada: LecturaBandeja = { filas: [], completa: true, usadas: 0 };
    const [primera, segunda] = BANDEJAS;
    const a = pos[primera].fin
      ? nada
      : await this.leerBandeja(v, primera, pos[primera], n, pos[segunda].fin ? cap : Math.max(1, cap - 1), vistos, null);
    const cotaA = a.completa ? null : (a.filas[a.filas.length - 1]?.clave ?? null);
    const b = pos[segunda].fin ? nada : await this.leerBandeja(v, segunda, pos[segunda], n, Math.max(1, cap - a.usadas), vistos, cotaA);

    const cota = Math.max(
      a.completa ? Number.NEGATIVE_INFINITY : (a.filas[a.filas.length - 1]?.clave ?? Number.POSITIVE_INFINITY),
      b.completa ? Number.NEGATIVE_INFINITY : (b.filas[b.filas.length - 1]?.clave ?? Number.POSITIVE_INFINITY),
    );
    const salida: Leida[] = [];
    let i = 0;
    let j = 0;
    while (salida.length < n) {
      const x = a.filas[i];
      const y = b.filas[j];
      const tomar = x !== undefined && (y === undefined || x.clave >= y.clave) ? x : y;
      if (tomar === undefined || tomar.clave < cota) break;
      salida.push(tomar);
      if (tomar === x) i++;
      else j++;
    }

    const avanzar = (previa: PosicionBandeja, lectura: LecturaBandeja, entregadas: number, tipo: TipoMsj): PosicionBandeja => {
      if (previa.fin) return previa;
      const ultima = [...salida].reverse().find((l) => l.tipoMsj === tipo);
      const base: PosicionBandeja =
        ultima === undefined
          ? previa
          : {
              pagina: ultima.pagina,
              ultimo: ultima.fila.meta.idSunat,
              ms: Number.isFinite(ultima.clave) ? ultima.clave : previa.ms,
              fin: false,
            };
      return { ...base, fin: lectura.completa && entregadas === lectura.filas.length };
    };
    const de = (tipo: TipoMsj): PosicionBandeja => (tipo === primera ? avanzar(pos[tipo], a, i, tipo) : avanzar(pos[tipo], b, j, tipo));
    const nueva: PosicionCursor = { 1: de(1), 2: de(2) };
    // H2: el leído que se entrega (y se guarda en BD) es el de la sesión: la misma regla con la que se abre.
    const mensajes: MetadatosMensajeSol[] = salida.map((l) => ({
      ...l.fila.meta,
      leidoEnSunat: t.vistos.get(l.fila.meta.idSunat)?.leido === true,
    }));
    return { mensajes, siguiente: nueva[1].fin && nueva[2].fin ? null : codificarCursor(nueva) };
  }

  /**
   * Lee una bandeja desde la página del cursor (solapamiento): descarta hasta el último entregado (o, si desapareció, hasta
   * el primero más antiguo que él) y lo ya visto en esta llamada (el visor repite filas cuando llegan mensajes). Para al
   * juntar `quiero` filas, al final de la bandeja, al agotar el presupuesto de páginas o, con `cota`, en cuanto la última
   * fila es más antigua que ella (lo que siga no se puede entregar en esta llamada).
   */
  private async leerBandeja(
    v: Visor,
    tipo: TipoMsj,
    pos: PosicionBandeja,
    quiero: number,
    presupuesto: number,
    vistos: Set<string>,
    cota: number | null,
  ): Promise<LecturaBandeja> {
    const filas: Leida[] = [];
    let pasado = pos.ultimo === null;
    let claveAnterior = pos.ms ?? Number.POSITIVE_INFINITY;
    let usadas = 0;
    for (let pagina = pos.pagina; ; pagina++) {
      const p = await v.irA(tipo, pagina);
      if (p === null) return { filas, completa: true, usadas };
      let nuevas = 0;
      for (const f of p.filas) {
        const clave = f.ms ?? claveAnterior;
        claveAnterior = clave;
        if (vistos.has(f.meta.idSunat)) continue;
        vistos.add(f.meta.idSunat);
        if (!pasado) {
          if (f.meta.idSunat === pos.ultimo) {
            pasado = true;
            continue;
          }
          if (pos.ms === null || f.ms === null || f.ms >= pos.ms) continue;
          pasado = true; // el último entregado ya no está: lo más antiguo que él no se entregó
        }
        // Más reciente que el último entregado: ya se entregó, o llegó después (lo toma la captura siguiente).
        if (pos.ms !== null && f.ms !== null && f.ms > pos.ms) continue;
        filas.push({ fila: f, tipoMsj: tipo, pagina: p.pagina, clave });
        nuevas++;
      }
      if (nuevas > 0 || p.ultima) usadas++;
      if (p.ultima) return { filas, completa: true, usadas };
      if (filas.length >= quiero || usadas >= presupuesto) return { filas, completa: false, usadas };
      const ultima = filas[filas.length - 1];
      if (cota !== null && ultima !== undefined && ultima.clave < cota) return { filas, completa: false, usadas };
    }
  }

  // ── Lectura de un mensaje (P-1 b) ──────────────────────────────────────────────────────────────────────────────

  async obtenerMensaje(
    credencial: CredencialSol,
    idSunat: string,
    opciones: { maxBytesAdjunto: number; maxBytesMensaje: number; lecturaCompleta?: boolean },
  ): Promise<MensajeSol> {
    // Nada que no sea un `codMensaje` canónico llega a SUNAT (ni a una URL): `07000099` no es otra forma de `7000099` (R2-H1).
    if (!esCodigoCanonico(idSunat)) throw new ErrorDatos();
    const { maxBytesAdjunto, maxBytesMensaje } = opciones;
    // 075 (D-1): solo el booleano `true` PROPIO de estas opciones autoriza (ni "true" ni 1, ni heredado del prototipo, T14-4);
    // se lee una vez, al entrar.
    const autorizada = lecturaCompletaPropia(opciones);
    const tope = (x: unknown): boolean => typeof x === "number" && Number.isFinite(x) && x >= 0;
    if (!tope(maxBytesAdjunto) || !tope(maxBytesMensaje)) throw new ErrorDatos();
    // T13: mientras el valor «leído» de `indEstado` no esté confirmado en SOL real, P-1 queda cerrado sin tocar SUNAT
    // (ni login ni sesión): un supuesto erróneo podría abrir un no leído.
    if (!INDICADOR_LEIDO_CONFIRMADO) throw new ErrorPortalSol("no_disponible");
    // T13: paso en curso, para el diagnóstico si falla (`fallo_lectura`); nunca lleva el código ni datos del mensaje.
    const paso: { actual: PasoLectura } = { actual: "sesion" };
    try {
      return await this.enSesion(credencial, async (t, v) => {
        try {
          return await this.abrirMensaje(t, v, idSunat, { maxBytesAdjunto, maxBytesMensaje }, paso, autorizada);
        } finally {
          // H1: ningún permiso de lectura sobrevive a la llamada, termine como termine.
          v.revocarLecturas();
        }
      });
    } catch (e) {
      this.avisarFalloLectura(paso.actual, e);
      throw e;
    }
  }

  /** (T13, solo con `diagnostico`) Evento `fallo_lectura`: el paso donde falló `obtenerMensaje` y la clase del error. */
  private avisarFalloLectura(paso: PasoLectura, e: unknown): void {
    if (this.op.diagnostico === undefined) return;
    const diag = crearDiagnostico(this.op.diagnostico);
    diag.fase = "menu";
    diag.emitir({ tipo: "fallo_lectura", paso, claseError: nombreClase(e) });
  }

  private async abrirMensaje(
    t: Trabajo,
    v: Visor,
    idSunat: string,
    _topes: { maxBytesAdjunto: number; maxBytesMensaje: number },
    paso: { actual: PasoLectura },
    autorizada: boolean,
  ): Promise<MensajeSol> {
    paso.actual = "validar";
    // Abrir un no leído lo marcaría en SUNAT (RF-126): sin autorización (075) no se pide nada.
    if (!autorizada && t.vistos.get(idSunat)?.leido === false) throw new ErrorPortalSol("no_leido");
    if (t.abiertos.has(idSunat)) throw new ErrorDatos();
    // R2-H2: con o sin listado previo, se recorren todas las páginas de las dos bandejas (JSON nuevo) antes de decidir.
    // Solo pestañas y flechas del visor (nunca una fila): ver `Visor.irA`.
    paso.actual = "buscar";
    const previo = await this.recorrer(v, t, idSunat);
    if (previo === undefined) throw new ErrorDatos();
    if (!autorizada && !previo.leido) throw new ErrorPortalSol("no_leido");
    // H3: justo antes de abrir, el leído se confirma en el JSON vigente (su página, pedida de nuevo).
    paso.actual = "confirmar";
    const info = await this.confirmar(v, t, idSunat, previo);
    if (info === undefined) throw new ErrorDatos();
    if (!autorizada && !info.leido) throw new ErrorPortalSol("no_leido");
    // 075 (D-1): el leído de la sesión justo antes de abrir (H2/H3: ante la duda, no leído ⇒ `marcaLeido: true`).
    const leidoAntes = info.leido;
    paso.actual = "autorizar";
    t.abiertos.add(idSunat);
    // Que el detalle automático del visor ya se haya abortado antes de abrir el permiso.
    await v.esperarQuietud();
    const formato = (): ErrorPortalSol => new ErrorPortalSol("formato");
    paso.actual = "detalle";
    const det = await v.leerAutorizado({
      ruta: RUTAS_VISOR.detalle,
      consulta: { [PARAMETROS_VISOR.tipo]: String(info.tipoMsj), [PARAMETROS_VISOR.codigo]: idSunat },
      max: JSON_VISOR.maxBytes,
      binario: false,
    });
    if (det.excedido || !("texto" in det)) throw formato();
    paso.actual = "parseo_detalle";
    const detalle = leerDetalle(det.texto, idSunat);
    // T13 · ALERTA: SUNAT dice que este detalle acaba de marcar el mensaje leído (la regla de leído falló). No se lee nada
    // más ni se reintenta (T14-3: clase `marcado`, motivo propio `marcado_por_sunat`); `fallo_lectura` y el contrato lo muestran.
    // 075 (D-1): con autorización, abrir un no leído lo marca: no es alerta, se declara en `marcaLeido`.
    if (detalle.updateLeido && !autorizada) throw new ErrorMarcadoSol();
    // T13: el contenido es `msjMensaje` y, si su `url` es usable (gendoc del mismo origen, ese código), ese documento.
    paso.actual = "contenido";
    const partes = detalle.mensaje === "" ? [] : [detalle.mensaje];
    const usados = Buffer.byteLength(detalle.mensaje, "utf8");
    if (usados > MAX_BYTES_CONTENIDO) throw formato();
    const url = clasificarUrlContenido(detalle.url, await v.origenVisor(), idSunat);
    if (url.href !== null) {
      const cont = await v.leerAutorizado({
        ruta: RUTAS_VISOR.contenido,
        absoluta: url.href,
        max: MAX_BYTES_CONTENIDO - usados,
        binario: false,
      });
      if (cont.excedido || !("texto" in cont)) throw formato();
      if (cont.texto !== "") partes.push(cont.texto);
    }
    if (partes.length === 0) throw formato();
    // T13: los adjuntos salen solo como metadatos (`descargable: false`): `bajarArchivo` no se pide en 046 (su forma real no
    // se conoce; `maxBytesAdjunto`/`maxBytesMensaje` se validan igual, por el puerto).
    const adjuntos: AdjuntoSol[] = detalle.adjuntos.map((a) => ({ idSunat: a.id, nombre: a.nombre, descargable: false, tamanoKb: a.tamanoKb }));
    const marcaLeido = autorizada && (!leidoAntes || detalle.updateLeido);
    return { idSunat, contenido: { formato: "html", cuerpo: partes.join("\n") }, adjuntos, marcaLeido };
  }

  /**
   * (H3) Vuelve a pedir la página del mensaje (desde la pestaña de su bandeja: JSON nuevo, nunca el ya visto) y sigue hacia
   * adelante, con el tope de páginas, si los mensajes nuevos lo corrieron. Cada página pedida ya pasó, fila por fila, por
   * `registrar` (`decidirLeido`): TODAS las apariciones del código en ella cuentan, no la primera. Devuelve el leído de la
   * sesión tras registrar lo nuevo (H2), o `undefined` si ya no aparece.
   */
  private async confirmar(v: Visor, t: Trabajo, idSunat: string, info: InfoMensaje): Promise<InfoMensaje | undefined> {
    let p = await v.irA(info.tipoMsj, info.pagina, true);
    for (let leidas = 1; p !== null; leidas++) {
      if (p.filas.some((f) => f.meta.idSunat === idSunat)) return t.vistos.get(idSunat);
      if (p.ultima || leidas >= this.op.maxPaginasPortal) return undefined;
      p = await v.irA(info.tipoMsj, p.pagina + 1);
    }
    return undefined;
  }

  /**
   * (R2-H2) Recorre TODAS las páginas de las dos bandejas (desde su pestaña: JSON nuevo), con el tope de páginas por
   * bandeja y el plazo de la llamada, y devuelve el leído del código según la regla de la sesión (`registrar`, la misma del
   * listado), o `undefined` si no aparece. Nunca se detiene en la primera aparición: si una bandeja tiene más páginas que
   * el tope, `ErrorPortalSol("buzon_demasiado_grande")` (T14-1: determinista, sin reintento ni otro login) y nada se abre.
   * Si se acaba el plazo de la llamada, el `Visor` lanza su error transitorio, como siempre.
   */
  private async recorrer(v: Visor, t: Trabajo, idSunat: string): Promise<InfoMensaje | undefined> {
    for (const tipo of BANDEJAS) {
      let completa = false;
      for (let pagina = 1; pagina <= this.op.maxPaginasPortal; pagina++) {
        const p = await v.irA(tipo, pagina, pagina === 1);
        if (p === null || p.ultima) {
          completa = true;
          break;
        }
      }
      if (!completa) throw new ErrorPortalSol("buzon_demasiado_grande");
    }
    return t.vistos.get(idSunat);
  }

  obtenerDeclaraciones621(): Promise<Declaracion621[]> {
    return Promise.reject(new ErrorPortalSol("no_disponible"));
  }
}

