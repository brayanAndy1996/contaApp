// SOL falso (046 · T1): datos y JSON del buzón. Todo sintético: ningún asunto, código ni remitente es de SUNAT.
// La forma del JSON es [I] (inventada a partir de lo observado el 2026-12-06: solo se conocen `codMensaje`, el asunto, la
// fecha y el leído); se confirma con el contrato (T13) y, si SUNAT difiere, se cambia aquí y en `json.ts`.
import type { Base, OpcionesBuzon, TipoMsj, VarianteHostil } from "./escenarios.js";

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
  /** Copia de los mensajes de una bandeja (por omisión, las notificaciones). */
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
  detalle(cod: string): string;
  gendoc(cod: string): string;
  archivo(cod: string, codArchivo: string): Buffer;
  /** ¿Existe el mensaje? */
  existe(cod: string): boolean;
  /** Marca leído; devuelve `true` si era no leído. */
  marcarLeido(cod: string): boolean;
}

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

const CODIGO_BASE: Record<TipoMsj, number> = { 1: 7_000_000, 2: 8_000_000 };

function asuntoPorOmision(seq: number, tipoMsj: TipoMsj): string {
  return tipoMsj === 1
    ? `Notificación sintética N° 0230${pad(seq, 6)} de prueba`
    : `Mensaje sintético N° 0231${pad(seq, 6)} de prueba`;
}

function porOmision(base: Base): { notificaciones: number; mensajes: number; noLeidos: number[]; tamano: number; llegada?: OpcionesBuzon["llegada"] } {
  if (base === "buzon_vacio") return { notificaciones: 0, mensajes: 0, noLeidos: [], tamano: 20 };
  if (base === "buzon_450") return { notificaciones: 450, mensajes: 0, noLeidos: [0, 3], tamano: 20 };
  if (base === "buzon_llegada_mitad") return { notificaciones: 60, mensajes: 0, noLeidos: [0, 3], tamano: 20, llegada: { alPedirPagina: 2, nuevos: 3 } };
  return { notificaciones: 25, mensajes: 0, noLeidos: [0, 3], tamano: 20 };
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
      1: crear(1, op.notificaciones ?? d.notificaciones, op.noLeidos ?? d.noLeidos),
      2: crear(2, op.mensajes ?? d.mensajes, op.mensajesNoLeidos ?? []),
    };
    llegadaHecha = false;
  }
  sembrar();

  const buscar = (cod: string): MensajeFalso | undefined => {
    for (const t of [1, 2] as const) {
      const m = bandejas[t].find((x) => x.codMensaje === cod);
      if (m) return m;
    }
    return undefined;
  };

  function llegan(n: number, tipoMsj: TipoMsj = 1): string[] {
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

  const fila = (m: MensajeFalso): Record<string, unknown> => ({
    codMensaje: m.codMensaje,
    desAsunto: m.asunto,
    desRemitente: m.remitente,
    fecMensaje: fechaLima(m.fecha),
    ...(sinIndicador ? {} : { indLeido: m.leido ? "1" : "0" }),
    indAdjunto: m.adjuntos.length > 0 ? "1" : "0",
  });

  function listarHostil(variante: VarianteHostil, cuerpo: Record<string, unknown>, filas: Record<string, unknown>[]): { estado: number; tipo: string; cuerpo: string } {
    const json = (o: unknown): { estado: number; tipo: string; cuerpo: string } => ({ estado: 200, tipo: "application/json", cuerpo: JSON.stringify(o) });
    const armar = (f: Record<string, unknown>[]): Record<string, unknown> => ({ ...cuerpo, listaMensajes: f });
    const f0 = filas[0] ?? fila(nuevo(1, 0, new Date(BASE_MS), false));
    switch (variante) {
      case "tipos":
        return json(armar([{ ...f0, codMensaje: 7000001, indLeido: ["1"], desAsunto: { x: 1 } }, ...filas.slice(1)]));
      case "campos_faltantes": {
        const sinCodigo = { ...f0 };
        delete sinCodigo.codMensaje;
        const sinAsunto = { ...(filas[1] ?? f0) };
        delete sinAsunto.desAsunto;
        return json(armar([sinCodigo, sinAsunto, ...filas.slice(2)]));
      }
      case "proto": {
        const texto = JSON.stringify(armar(filas.length > 0 ? filas : [f0]));
        return { estado: 200, tipo: "application/json", cuerpo: texto.replace(/^\{/, '{"__proto__":{"polluted":true},').replace('{"codMensaje"', '{"__proto__":{"indLeido":"1"},"codMensaje"') };
      }
      case "codigo_fuera_patron":
        return json(armar([{ ...f0, codMensaje: '../../etc/passwd"><script>x</script>' }, ...filas.slice(1)]));
      case "asunto_control":
        return json(armar([{ ...f0, desAsunto: "Asunto \u0000con\u001b[31m control\r\ny salto " }, ...filas.slice(1)]));
      case "fecha_ilegible":
        return json(armar([{ ...f0, fecMensaje: "no es una fecha" }, ...filas.slice(1)]));
      case "fechas_no_descendentes": {
        const a = filas[0] ?? f0;
        const b = filas[1] ?? { ...f0, codMensaje: "7999999" };
        return json(armar([{ ...a, fecMensaje: b.fecMensaje }, { ...b, fecMensaje: a.fecMensaje }, ...filas.slice(2)]));
      }
      case "sobre_tope":
        return json(armar(Array.from({ length: 500 }, (_, i) => ({ ...f0, codMensaje: String(6_000_000 + i), fecMensaje: fechaLima(new Date(BASE_MS - i * 1000)) }))));
      case "cuerpo_gigante":
        return json({ ...armar(filas), relleno: "x".repeat(2_500_000) });
      case "json_invalido":
        return { estado: 200, tipo: "application/json", cuerpo: '{"codError":"0","listaMensajes":[{"codMensaje":' };
      case "html":
        return { estado: 200, tipo: "text/html; charset=utf-8", cuerpo: "<html><body>Su sesión ha expirado (texto sintético)</body></html>" };
      case "total_inconsistente":
        return json({ ...armar(filas), totalPaginas: -3, totalRegistros: "muchos" });
    }
  }

  function listar(tipoMsj: number, pagina: number, ascendente: boolean): { estado: number; tipo: string; cuerpo: string } {
    const tipo: TipoMsj = tipoMsj === 2 ? 2 : 1;
    if (tipo === 1 && llegadaCfg && !llegadaHecha && pagina === llegadaCfg.alPedirPagina) {
      llegadaHecha = true;
      llegan(llegadaCfg.nuevos, 1);
    }
    const todos = ascendente ? [...bandejas[tipo]].reverse() : bandejas[tipo];
    const totalPaginas = Math.ceil(todos.length / tamanoPagina);
    const filas = todos.slice((pagina - 1) * tamanoPagina, pagina * tamanoPagina).map(fila);
    const cuerpo = { codError: "0", tipoMsj: tipo, page: pagina, totalPaginas, totalRegistros: todos.length };
    if (hostil && pagina === (hostil.enPagina ?? 1)) return listarHostil(hostil.variante, cuerpo, filas);
    return { estado: 200, tipo: "application/json", cuerpo: JSON.stringify({ ...cuerpo, listaMensajes: filas }) };
  }

  const controlador: BuzonFalso = {
    mensajes: (t = 1) => bandejas[t].map((m) => ({ ...m, adjuntos: [...m.adjuntos] })),
    noLeidos: (t = 1) => bandejas[t].filter((m) => !m.leido).map((m) => m.codMensaje),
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
    carpetas: () =>
      JSON.stringify({
        codError: "0",
        carpetas: [
          { codCarpeta: 0, tipoMsj: 1, nombre: "Buzón Notificaciones", noLeidos: bandejas[1].filter((m) => !m.leido).length },
          { codCarpeta: 0, tipoMsj: 2, nombre: "Buzón Mensajes", noLeidos: bandejas[2].filter((m) => !m.leido).length },
        ],
      }),
    detalle(cod) {
      const m = buscar(cod);
      if (!m) return JSON.stringify({ codError: "1", mensaje: "no existe" });
      return JSON.stringify({
        codError: "0",
        codMensaje: m.codMensaje,
        desAsunto: m.asunto,
        fecMensaje: fechaLima(m.fecha),
        urlContenido: `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${m.codMensaje}`,
        adjuntos: m.adjuntos.map((a) => ({ codArchivo: a.codArchivo, nomArchivo: a.nombre })),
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
