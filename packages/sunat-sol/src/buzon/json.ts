// 046 · JSON del visor del buzón → metadatos (CA-2, CA-6). Puro (sin IO): valida la forma con topes y falla cerrado con
// `ErrorPortalSol("formato")`; nunca adivina un dato (sin indicador de leído no hay `false` inventado) y nunca repite nada del
// cuerpo en el error. La fecha ilegible no es error (U-1 de 023): esa fila lleva la fecha tal como vino.
import type { MetadatosMensajeSol } from "@contapp/sunat";
import { ErrorPortalSol } from "../errores.js";
import { JSON_VISOR } from "../selectores.js";

export type TipoMsj = 1 | 2;

/** Una fila del listado, ya validada. */
export interface FilaVisor {
  meta: MetadatosMensajeSol;
  /** Instante de la fecha (ms) o `null` si la fecha no se pudo leer. */
  ms: number | null;
}

/** Una página del listado, ya validada. */
export interface PaginaVisor {
  tipoMsj: TipoMsj;
  pagina: number;
  totalPaginas: number;
  filas: FilaVisor[];
  /** ¿Es la última página de su bandeja? */
  ultima: boolean;
}

/** Detalle de un mensaje (P-1), ya validado. */
export interface DetalleVisor {
  adjuntos: { codArchivo: string; nombre: string }[];
}

const formato = (): ErrorPortalSol => new ErrorPortalSol("formato");

type Objeto = Record<string, unknown>;

const esObjeto = (v: unknown): v is Objeto =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Recorre todo el valor y falla si algún objeto trae una clave prohibida (`__proto__`…) o anida de más. */
function exigirSinClavesProhibidas(v: unknown, profundidad = 0): void {
  if (profundidad > 8) throw formato();
  if (Array.isArray(v)) {
    for (const x of v) exigirSinClavesProhibidas(x, profundidad + 1);
    return;
  }
  if (typeof v !== "object" || v === null) return;
  for (const k of Object.keys(v)) {
    if ((JSON_VISOR.clavesProhibidas as readonly string[]).includes(k)) throw formato();
    exigirSinClavesProhibidas((v as Objeto)[k], profundidad + 1);
  }
}

/** Texto JSON → valor, con tope de bytes y sin claves prohibidas. */
export function parsearJson(texto: string): unknown {
  if (Buffer.byteLength(texto, "utf8") > JSON_VISOR.maxBytes) throw formato();
  let v: unknown;
  try {
    v = JSON.parse(texto);
  } catch {
    throw formato();
  }
  exigirSinClavesProhibidas(v);
  return v;
}

const propio = (o: Objeto, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Texto corto sin caracteres de control. */
function texto(v: unknown, max: number): string {
  if (typeof v !== "string" || v.length > max || JSON_VISOR.control.test(v)) throw formato();
  return v;
}

function entero(v: unknown, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw formato();
  return v;
}

/** `codError` del visor: «0» (texto o número) es éxito; cualquier otra cosa, formato. */
function exigirSinError(o: Objeto): void {
  const c = propio(o, "codError");
  if (c !== "0" && c !== 0) throw formato();
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** `dd/MM/yyyy HH:mm:ss` (Lima) → ISO con `-05:00` e instante; `null` si no se puede leer o la fecha no existe. */
export function fechaLima(t: string): { iso: string; ms: number } | null {
  const m = JSON_VISOR.patronFecha.exec(t);
  if (m === null) return null;
  const [d, mes, a, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  if (mes < 1 || mes > 12 || d < 1 || h > 23 || mi > 59 || s > 59 || a < 1900) return null;
  const diasMes = new Date(Date.UTC(a, mes, 0)).getUTCDate();
  if (d > diasMes) return null;
  return {
    iso: `${a}-${pad(mes)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}${JSON_VISOR.zonaLima}`,
    ms: Date.UTC(a, mes - 1, d, h + 5, mi, s),
  };
}

/**
 * (T11 r2, R2-H1) Forma canónica ÚNICA de un `codMensaje`: solo dígitos (`patronCodigo`) y sin ceros a la izquierda; `null`
 * si no tiene forma de código (número, signo, espacios…). `7000099`, `07000099` y `007000099` son el MISMO mensaje (un
 * servidor que lee el parámetro como número no los distingue): toda comparación, todo conjunto de vistos y todo
 * `idSunat` que sale del listado usa esta forma, así la regla conservadora de H2 ve la contradicción.
 */
export function canonizarCodigo(v: unknown): string | null {
  if (typeof v !== "string" || !JSON_VISOR.patronCodigo.test(v)) return null;
  return v.replace(/^0+(?=[0-9])/, "");
}

/** ¿`v` es un `codMensaje` YA en su forma canónica? Lo que entra desde fuera (abrir, cursor) debe serlo; si no, `ErrorDatos`. */
export const esCodigoCanonico = (v: unknown): v is string => typeof v === "string" && canonizarCodigo(v) === v;

function fila(v: unknown): FilaVisor {
  if (!esObjeto(v)) throw formato();
  const cod = canonizarCodigo(propio(v, "codMensaje"));
  if (cod === null) throw formato();
  const asunto = texto(propio(v, "desAsunto"), JSON_VISOR.maxTexto);
  const remitente = texto(propio(v, "desRemitente"), JSON_VISOR.maxTexto);
  const fechaCruda = texto(propio(v, "fecMensaje"), JSON_VISOR.maxFecha);
  // El leído en SUNAT es obligatorio: sin él no se sabe si abrirlo lo marcaría (plan «Leído en SUNAT»).
  const leido = propio(v, "indLeido");
  if (leido !== "0" && leido !== "1") throw formato();
  const fecha = fechaLima(fechaCruda);
  return {
    meta: {
      idSunat: cod,
      asunto,
      remitente,
      fecha: fecha?.iso ?? fechaCruda,
      codigoTipo: null,
      leidoEnSunat: leido === "1",
      adjuntos: [],
    },
    ms: fecha?.ms ?? null,
  };
}

/**
 * Valida una respuesta de `listNotiMenPag` de la bandeja y página esperadas. Cualquier desvío → `formato` (la página
 * entera se descarta): campos faltantes o de otro tipo, claves prohibidas, código fuera de patrón, textos con control,
 * más filas que el tope, totales imposibles, otra página u otra bandeja, o fechas que no vienen de la más reciente a la
 * más antigua.
 */
export function leerListado(texto_: string, esperado: { tipoMsj: TipoMsj; pagina: number }): PaginaVisor {
  const v = parsearJson(texto_);
  if (!esObjeto(v)) throw formato();
  exigirSinError(v);
  const pagina = entero(propio(v, "page"), 1, JSON_VISOR.maxPaginas);
  if (pagina !== esperado.pagina) throw formato();
  const tipo = propio(v, "tipoMsj");
  if (tipo !== undefined && tipo !== esperado.tipoMsj && tipo !== String(esperado.tipoMsj)) throw formato();
  const totalPaginas = entero(propio(v, "totalPaginas"), 0, JSON_VISOR.maxPaginas);
  entero(propio(v, "totalRegistros"), 0, JSON_VISOR.maxPaginas * JSON_VISOR.maxFilas);
  const lista = propio(v, "listaMensajes");
  if (!Array.isArray(lista) || lista.length > JSON_VISOR.maxFilas) throw formato();
  const filas = lista.map(fila);
  let previo: number | null = null;
  for (const f of filas) {
    if (f.ms === null) continue;
    if (previo !== null && f.ms > previo) throw formato();
    previo = f.ms;
  }
  return { tipoMsj: esperado.tipoMsj, pagina, totalPaginas, filas, ultima: filas.length === 0 || pagina >= totalPaginas };
}

/** (P-1) Valida el detalle de `codMensaje`: el mismo código y adjuntos con forma. */
export function leerDetalle(texto_: string, codMensaje: string): DetalleVisor {
  const v = parsearJson(texto_);
  if (!esObjeto(v)) throw formato();
  exigirSinError(v);
  if (propio(v, "codMensaje") !== codMensaje) throw formato();
  const lista = propio(v, "adjuntos") ?? [];
  if (!Array.isArray(lista) || lista.length > JSON_VISOR.maxAdjuntos) throw formato();
  const vistos = new Set<string>();
  const adjuntos = lista.map((a) => {
    if (!esObjeto(a)) throw formato();
    const cod = propio(a, "codArchivo");
    if (typeof cod !== "string" || !JSON_VISOR.patronArchivo.test(cod) || vistos.has(cod)) throw formato();
    vistos.add(cod);
    return { codArchivo: cod, nombre: texto(propio(a, "nomArchivo"), JSON_VISOR.maxTexto) };
  });
  return { adjuntos };
}
