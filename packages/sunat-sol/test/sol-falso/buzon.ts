// SOL falso (046 · T1): datos y JSON del buzón. Todo sintético: ningún asunto, código ni remitente es de SUNAT.
// T13: la forma del JSON replica la de SOL real (nombres y tipos vistos en la corrida `listar` del 2026-12-09: `rows`,
// `codMensaje` numérico, `indEstado`, `fecPublica`…, 25 filas por página). Confirmado T13: `indEstado` 1 = leído,
// `total` = páginas y `records` = mensajes, notificaciones = `tipoMsj` 2 y mensajes = `tipoMsj` 1 (ver `FORMAS.md`).
import { INDICADOR_LEIDO } from "../../src/selectores.js";
import type { Base, OpcionesBuzon, TipoMsj, VarianteHostil } from "./escenarios.js";

/** `indEstado` de un leído: el del adaptador (`INDICADOR_LEIDO` = 1, confirmado T13). */
export const IND_ESTADO_LEIDO: number = INDICADOR_LEIDO;
/** `indEstado` de un no leído: el otro valor que trae SOL real (0). */
export const IND_ESTADO_NO_LEIDO: number = IND_ESTADO_LEIDO === 0 ? 1 : 0;

export interface AdjuntoFalso {
  codArchivo: string;
  nombre: string;
}

export interface MensajeFalso {
  codMensaje: string;
  tipoMsj: TipoMsj;
  /** Crece con la recencia dentro de su bandeja. */
  seq: number;
  asunto: string;
  remitente: string;
  fecha: Date;
  leido: boolean;
  adjuntos: AdjuntoFalso[];
}

/** Lo que un test puede mirar y tocar del buzón de un escenario. Las listas van del más reciente al más antiguo. */
export interface BuzonFalso {
  /** Copia de los mensajes de una bandeja (por omisión, las notificaciones: `tipoMsj` 2). */
  mensajes(tipoMsj?: TipoMsj): MensajeFalso[];
  /** `codMensaje` no leídos hoy en SOL (el falso), del más reciente al más antiguo. */
  noLeidos(tipoMsj?: TipoMsj): string[];
  /** Fecha del mensaje como debe quedar tras el adaptador: ISO con `-05:00`. */
  fechaIso(m: MensajeFalso): string;
  /** Llegan `n` mensajes más recientes ahora (sin leer). Devuelve sus `codMensaje`, el más reciente primero. */
  llegan(n: number, tipoMsj?: TipoMsj): string[];
  /** Fuerza el estado de lectura de un mensaje (no cuenta en `marcadosLeido`). */
  fijarLeido(codMensaje: string, leido: boolean): void;
  /** Vuelve al conjunto inicial del escenario (y rearma la llegada a mitad). */
  restaurar(): void;
}

export interface EstadoBuzon {
  controlador: BuzonFalso;
  tamanoPagina: number;
  /** Respuesta de `listNotiMenPag`. */
  listar(tipoMsj: number, pagina: number, ascendente: boolean): { estado: number; tipo: string; cuerpo: string };
  /** Respuesta de `ajax/listarCarpetas` (el contador sale del estado actual). */
  carpetas(): string;
  /**
   * Respuesta de `obtenerDetalleNotiMen` con la forma real (T13). `origen` = el del pedido (para `url`); `recienLeido` = este
   * mismo pedido acaba de marcarlo leído (→ `updateLeido: true`, como SUNAT).
   */
  detalle(cod: string, ctx: { origen: string; recienLeido: boolean }): string;
  gendoc(cod: string): string;
  archivo(cod: string, codArchivo: string): Buffer;
  /** ¿Existe el mensaje? */
  existe(cod: string): boolean;
  /** Marca leído; devuelve `true` si era no leído. */
  marcarLeido(cod: string): boolean;
}

/** Titular del detalle por omisión (sintético): SOL real manda aquí el RUC y el nombre del contribuyente. */
export const TITULAR_SINTETICO = { codUsuario: "20000000001", nombUsuario: "CONTRIBUYENTE SINTETICO SAC" } as const;

/** Elemento casi vacío de `listAttach` (SOL real trae uno así además de los adjuntos con nombre). */
const ADJUNTO_VACIO: Readonly<Record<string, unknown>> = {
  codMensaje: null,
  codArchivo: null,
  nomArchivo: null,
  nomAdjunto: null,
  cntTamarch: null,
  numId: null,
  indMensaje: "3",
  numEcm: "",
  desArchivo: null,
  codTipo: null,
};

const BASE_MS = Date.UTC(2026, 11, 8, 22, 0, 0); // 2026-12-08 17:00 en Lima
const PASO_MS = 37 * 60_000;
const LIMA_MS = 5 * 3600_000;

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

/** `dd/MM/yyyy HH:mm:ss` en hora de Lima (forma [I] del JSON). */
export function fechaLima(d: Date): string {
  const l = new Date(d.getTime() - LIMA_MS);
  return `${pad(l.getUTCDate())}/${pad(l.getUTCMonth() + 1)}/${l.getUTCFullYear()} ${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}:${pad(l.getUTCSeconds())}`;
}
export function fechaIsoLima(d: Date): string {
  const l = new Date(d.getTime() - LIMA_MS);
  return `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())}T${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}:${pad(l.getUTCSeconds())}-05:00`;
}

/** Notificaciones (`tipoMsj` 2, como SOL real) y mensajes (`tipoMsj` 1). */
export const NOTIFICACIONES: TipoMsj = 2;
export const MENSAJES: TipoMsj = 1;

const CODIGO_BASE: Record<TipoMsj, number> = { [NOTIFICACIONES]: 7_000_000, [MENSAJES]: 8_000_000 } as Record<TipoMsj, number>;

function asuntoPorOmision(seq: number, tipoMsj: TipoMsj): string {
  return tipoMsj === NOTIFICACIONES
    ? `Notificación sintética N° 0230${pad(seq, 6)} de prueba`
    : `Mensaje sintético N° 0231${pad(seq, 6)} de prueba`;
}

function porOmision(base: Base): { notificaciones: number; mensajes: number; noLeidos: number[]; tamano: number; llegada?: OpcionesBuzon["llegada"] } {
  if (base === "buzon_vacio") return { notificaciones: 0, mensajes: 0, noLeidos: [], tamano: 25 };
  if (base === "buzon_450") return { notificaciones: 450, mensajes: 0, noLeidos: [0, 3], tamano: 25 };
  if (base === "buzon_llegada_mitad") return { notificaciones: 60, mensajes: 0, noLeidos: [0, 3], tamano: 25, llegada: { alPedirPagina: 2, nuevos: 3 } };
  return { notificaciones: 25, mensajes: 0, noLeidos: [0, 3], tamano: 25 };
}

export function crearEstadoBuzon(base: Base, op: OpcionesBuzon): EstadoBuzon {
  const d = porOmision(base);
  const tamanoPagina = Math.max(1, op.tamanoPagina ?? d.tamano);
  const llegadaCfg = op.llegada ?? d.llegada;
  const asuntoDe = op.asunto ?? asuntoPorOmision;
  const sinIndicador = base === "buzon_sin_leido";
  const hostil = base === "buzon_json_hostil" && !op.hostil ? { variante: "tipos" as VarianteHostil } : op.hostil;

  let bandejas: Record<TipoMsj, MensajeFalso[]> = { 1: [], 2: [] };
  let llegadaHecha = false;

  const nuevo = (tipoMsj: TipoMsj, seq: number, fecha: Date, leido: boolean): MensajeFalso => {
    const codMensaje = String(CODIGO_BASE[tipoMsj] + seq);
    return {
      codMensaje,
      tipoMsj,
      seq,
      asunto: asuntoDe(seq, tipoMsj),
      remitente: "SUNAT (sintético)",
      fecha,
      leido,
      adjuntos: seq % 5 === 0 ? [{ codArchivo: `A${codMensaje}`, nombre: `anexo-${seq}.pdf` }] : [],
    };
  };

  function sembrar(): void {
    const crear = (tipoMsj: TipoMsj, n: number, noLeidos: readonly number[]): MensajeFalso[] =>
      Array.from({ length: n }, (_, i) => nuevo(tipoMsj, n - 1 - i, new Date(BASE_MS - i * PASO_MS), !noLeidos.includes(i)));
    bandejas = {
      [NOTIFICACIONES]: crear(NOTIFICACIONES, op.notificaciones ?? d.notificaciones, op.noLeidos ?? d.noLeidos),
      [MENSAJES]: crear(MENSAJES, op.mensajes ?? d.mensajes, op.mensajesNoLeidos ?? []),
    } as Record<TipoMsj, MensajeFalso[]>;
    llegadaHecha = false;
  }
  sembrar();

  const buscar = (cod: string): MensajeFalso | undefined => {
    for (const t of [NOTIFICACIONES, MENSAJES]) {
      const m = bandejas[t].find((x) => x.codMensaje === cod);
      if (m) return m;
    }
    return undefined;
  };

  function llegan(n: number, tipoMsj: TipoMsj = NOTIFICACIONES): string[] {
    const lista = bandejas[tipoMsj];
    const cabeza = lista[0];
    const nuevos: MensajeFalso[] = [];
    let seq = cabeza ? cabeza.seq : -1;
    let ms = cabeza ? cabeza.fecha.getTime() : BASE_MS - PASO_MS;
    for (let i = 0; i < n; i++) {
      seq += 1;
      ms += 5 * 60_000;
      nuevos.unshift(nuevo(tipoMsj, seq, new Date(ms), false));
    }
    bandejas[tipoMsj] = [...nuevos, ...lista];
    return nuevos.map((m) => m.codMensaje);
  }

  /** Fila con la forma de SOL real (mismos nombres, tipos y orden de claves; valores sintéticos). */
  const fila = (m: MensajeFalso, pagina: number): Record<string, unknown> => {
    const f = fechaLima(m.fecha);
    return {
      numPag: pagina,
      codMensaje: Number(m.codMensaje),
      ...(sinIndicador ? {} : { indEstado: m.leido ? IND_ESTADO_LEIDO : IND_ESTADO_NO_LEIDO }),
      indDesta: 0,
      indUrg: 0,
      fecVigencia: f,
      indTipmsj: m.tipoMsj,
      desAsunto: m.asunto,
      fecEnvio: f,
      fecPublica: f,
      codUsremisor: m.remitente,
      indTexto: 1,
      indTipgen: 1,
      codDepen: null,
      indAviso: 0,
      cantidadArchAdj: m.adjuntos.length,
      codEtiqueta: "00",
      indMensaje: 1,
      codCarpeta: null,
      numRuc: null,
    };
  };

  function listarHostil(variante: VarianteHostil, cuerpo: Record<string, unknown>, filas: Record<string, unknown>[]): { estado: number; tipo: string; cuerpo: string } {
    const json = (o: unknown): { estado: number; tipo: string; cuerpo: string } => ({ estado: 200, tipo: "application/json", cuerpo: JSON.stringify(o) });
    const armar = (f: Record<string, unknown>[]): Record<string, unknown> => ({ ...cuerpo, rows: f });
    const f0 = filas[0] ?? fila(nuevo(NOTIFICACIONES, 0, new Date(BASE_MS), false), 1);
    switch (variante) {
      case "tipos":
        return json(armar([{ ...f0, codMensaje: true, indEstado: ["1"], desAsunto: { x: 1 } }, ...filas.slice(1)]));
      case "campos_faltantes": {
        const sinCodigo = { ...f0 };
        delete sinCodigo.codMensaje;
        const sinAsunto = { ...(filas[1] ?? f0) };
        delete sinAsunto.desAsunto;
        return json(armar([sinCodigo, sinAsunto, ...filas.slice(2)]));
      }
      case "proto": {
        const texto = JSON.stringify(armar(filas.length > 0 ? filas : [f0]));
        return { estado: 200, tipo: "application/json", cuerpo: texto.replace(/^\{/, '{"__proto__":{"polluted":true},').replace('{"numPag"', `{"__proto__":{"indEstado":${IND_ESTADO_LEIDO}},"numPag"`) };
      }
      case "codigo_fuera_patron":
        return json(armar([{ ...f0, codMensaje: '../../etc/passwd"><script>x</script>' }, ...filas.slice(1)]));
      case "asunto_control":
        return json(armar([{ ...f0, desAsunto: "Asunto \u0000con\u001b[31m control\r\ny salto " }, ...filas.slice(1)]));
      case "fecha_ilegible":
        return json(armar([{ ...f0, fecPublica: "no es una fecha" }, ...filas.slice(1)]));
      case "fechas_no_descendentes": {
        const a = filas[0] ?? f0;
        const b = filas[1] ?? { ...f0, codMensaje: 7999999 };
        return json(armar([{ ...a, fecPublica: b.fecPublica }, { ...b, fecPublica: a.fecPublica }, ...filas.slice(2)]));
      }
      case "sobre_tope":
        return json(armar(Array.from({ length: 500 }, (_, i) => ({ ...f0, codMensaje: 6_000_000 + i, fecPublica: fechaLima(new Date(BASE_MS - i * 1000)) }))));
      case "cuerpo_gigante":
        return json({ ...armar(filas), relleno: "x".repeat(2_500_000) });
      case "json_invalido":
        return { estado: 200, tipo: "application/json", cuerpo: '{"estadoRespuesta":null,"rows":[{"numPag":1,"codMensaje":' };
      case "html":
        return { estado: 200, tipo: "text/html; charset=utf-8", cuerpo: "<html><body>Su sesión ha expirado (texto sintético)</body></html>" };
      case "total_inconsistente":
        return json({ ...armar(filas), total: -3, records: "muchos" });
    }
  }

  function listar(tipoMsj: number, pagina: number, ascendente: boolean): { estado: number; tipo: string; cuerpo: string } {
    const tipo: TipoMsj = tipoMsj === MENSAJES ? MENSAJES : NOTIFICACIONES;
    if (tipo === NOTIFICACIONES && llegadaCfg && !llegadaHecha && pagina === llegadaCfg.alPedirPagina) {
      llegadaHecha = true;
      llegan(llegadaCfg.nuevos, NOTIFICACIONES);
    }
    const todos = ascendente ? [...bandejas[tipo]].reverse() : bandejas[tipo];
    const totalPaginas = Math.ceil(todos.length / tamanoPagina);
    const filas = todos.slice((pagina - 1) * tamanoPagina, pagina * tamanoPagina).map((m) => fila(m, pagina));
    // Forma de SOL real: `page` llega en null; `total` = páginas y `records` = mensajes (confirmado T13).
    const cuerpo = {
      estadoRespuesta: null,
      page: null,
      startPage: totalPaginas === 0 ? 0 : 1,
      endPage: totalPaginas,
      total: totalPaginas,
      records: todos.length,
    };
    if (hostil && pagina === (hostil.enPagina ?? 1)) return listarHostil(hostil.variante, cuerpo, filas);
    return { estado: 200, tipo: "application/json", cuerpo: JSON.stringify({ ...cuerpo, rows: filas }) };
  }

  const controlador: BuzonFalso = {
    mensajes: (t = NOTIFICACIONES) => bandejas[t].map((m) => ({ ...m, adjuntos: [...m.adjuntos] })),
    noLeidos: (t = NOTIFICACIONES) => bandejas[t].filter((m) => !m.leido).map((m) => m.codMensaje),
    fechaIso: (m) => fechaIsoLima(m.fecha),
    llegan,
    fijarLeido(cod, leido) {
      const m = buscar(cod);
      if (m) m.leido = leido;
    },
    restaurar: sembrar,
  };

  return {
    controlador,
    tamanoPagina,
    listar,
    // Forma de SOL real: arreglo de 2 carpetas. `cantMensajes` = no leídos de la carpeta [I]. El visor pinta estos
    // contadores en `span.count-noti` / `span.count-mensj` (confirmado T13 en el HTML del visor).
    carpetas: () =>
      JSON.stringify(
        [NOTIFICACIONES, MENSAJES].map((t) => ({
          codCarpeta: t === NOTIFICACIONES ? "01" : "02",
          codMensaje: 0,
          numRuc: null,
          nomCarpeta: t === NOTIFICACIONES ? "Notificaciones" : "Mensajes",
          codUsumodif: null,
          codUsuregis: null,
          cantMensajes: bandejas[t].filter((m) => !m.leido).length,
        })),
      ),
    detalle(cod, ctx) {
      if (op.detalle) return op.detalle(cod);
      const m = buscar(cod);
      // Código ajeno: SOL real [I]; el falso responde un detalle vacío (sin contenido ni url).
      const t = op.titular ?? TITULAR_SINTETICO;
      const adjunto = (a: AdjuntoFalso, i: number): Record<string, unknown> => ({
        ...ADJUNTO_VACIO,
        codArchivo: 900 + i,
        nomArchivo: a.nombre,
        cntTamarch: 123 + i,
        numId: Number(a.codArchivo.replace(/[^0-9]/g, "").slice(-6) || "0") * 10 + i,
        indMensaje: "2",
      });
      // Forma EXACTA de SOL real (corrida `leer` del 2026-12-10; ver `FORMAS.md`): metadatos en `null`, contenido en
      // `msjMensaje`, documento en `url`, adjuntos en `listAttach` (+ uno casi vacío) y los datos del titular.
      return JSON.stringify({
        codMensaje: null,
        indTipmsj: null,
        desAsunto: null,
        msjMensaje: m ? (op.mensaje ? op.mensaje(m.codMensaje) : `<p>Texto sintético del mensaje ${m.codMensaje}.</p>`) : "",
        codUsremisor: null,
        indTexto: "3",
        codUsuario: t.codUsuario,
        nombUsuario: t.nombUsuario,
        indEstado: null,
        fecEnvio: null,
        fecLectura: null,
        fecEliminado: null,
        fecVigencia: null,
        tipoDestino: 0,
        objDestino: null,
        listAttach: [...(m?.adjuntos ?? []).map(adjunto), { ...ADJUNTO_VACIO, indMensaje: "3" }],
        archivoAdjunto: false,
        indTipGen: null,
        fecPublica: null,
        indAlerta: null,
        msjAdicional: null,
        nombreEmisor: null,
        registroEmisor: null,
        mailEmisor: null,
        codTipnotif: null,
        codDepen: "0023",
        indAviso: null,
        updateLeido: op.updateLeido ?? ctx.recienLeido,
        url: !m
          ? ""
          : op.urlContenido
            ? op.urlContenido(m.codMensaje, ctx.origen)
            : `${ctx.origen}/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${m.codMensaje}`,
        indDesta: 0,
        indUrg: 0,
        sistema: 0,
        countNotiMen: [0, bandejas[MENSAJES].filter((x) => !x.leido).length, 0],
        codTipos: ["00", "01", "00"],
      });
    },
    gendoc: (cod) => (op.contenido ? op.contenido(cod) : `<html><body><p>Contenido sintético del mensaje ${cod.replace(/[^0-9A-Za-z]/g, "")}.</p></body></html>`),
    archivo: (cod, codArchivo) => Buffer.from(`%PDF-1.4 sintetico ${cod.replace(/[^0-9A-Za-z]/g, "")} ${codArchivo.replace(/[^0-9A-Za-z]/g, "")}`),
    existe: (cod) => buscar(cod) !== undefined,
    marcarLeido(cod) {
      const m = buscar(cod);
      if (!m || m.leido) return false;
      m.leido = true;
      return true;
    },
  };
}
