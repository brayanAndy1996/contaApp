// 046 · JSON del visor del buzón → metadatos (CA-2, CA-6). Puro (sin IO): valida la forma con topes y falla cerrado con
// `ErrorPortalSol("formato")`; nunca adivina un dato (sin indicador de leído no hay `false` inventado) y nunca repite nada del
// cuerpo en el error. La fecha ilegible no es error (U-1 de 023): esa fila lleva la fecha tal como vino.
// T13: forma real de SOL (`rows`, `codMensaje` numérico, `indEstado`, `fecPublica`, `cantidadArchAdj`; ver `JSON_VISOR.campos`).
import type { MetadatosMensajeSol } from "@contapp/sunat";
import { ErrorPortalSol } from "../errores.js";
import { parametrosConsulta, urlPermitida } from "../guardas.js";
import { HOST_PRUEBAS, INDICADOR_LEIDO, JSON_VISOR, PARAMETROS_VISOR, PATRON_LECTURAS, RUTAS_VISOR } from "../selectores.js";

export type TipoMsj = 1 | 2;

/** Una fila del listado, ya validada. */
export interface FilaVisor {
  meta: MetadatosMensajeSol;
  /** Instante de la fecha (ms) o `null` si la fecha no se pudo leer. */
  ms: number | null;
  /** `cantidadArchAdj`: cuántos adjuntos tiene (sus nombres y códigos solo vienen con el detalle, P-1). */
  adjuntos: number;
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

/** Un adjunto con nombre del detalle (P-1): solo metadatos (046 no descarga archivos, T13). */
export interface AdjuntoDetalle {
  /** `numId` como texto, o vacío si SUNAT no lo da. */
  id: string;
  nombre: string;
  /** `cntTamarch` (KB, según SUNAT [I]) o `null`. */
  tamanoKb: number | null;
}

/**
 * Detalle de un mensaje (P-1), ya validado. Forma real de `obtenerDetalleNotiMen` (T13, corrida `leer` del 2026-12-10): el
 * contenido es `msjMensaje` (texto/HTML no confiable: nunca se ejecuta) y, si aplica, el documento de `url` (gendoc). Los
 * metadatos (asunto, fecha, remitente) vienen del listado: en el detalle son `null`. `codUsuario` y `nombUsuario` (RUC y
 * nombre del titular) NUNCA se leen ni se guardan.
 */
export interface DetalleVisor {
  /** `msjMensaje` (vacío si vino `null`). */
  mensaje: string;
  /** `url` tal como vino (sin validar: ver `clasificarUrlContenido`), o `null`. */
  url: string | null;
  /** `updateLeido`: `true` = SUNAT lo acaba de marcar leído (ALERTA en P-1). */
  updateLeido: boolean;
  adjuntos: AdjuntoDetalle[];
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
 * (T11 r2, R2-H1) Forma canónica ÚNICA de un `codMensaje`: texto de solo dígitos y sin ceros a la izquierda; `null` si no
 * tiene forma de código (signo, espacios, decimales…). `7000099`, `07000099` y `007000099` son el MISMO mensaje (un
 * servidor que lee el parámetro como número no los distingue): toda comparación, todo conjunto de vistos y todo
 * `idSunat` que sale del listado usa esta forma, así la regla conservadora de H2 ve la contradicción.
 * T13: SOL real manda `codMensaje` como NÚMERO: un entero positivo seguro se canoniza igual que su texto (misma regla H2:
 * `7000099` y `"07000099"` son el mismo mensaje). Un número no entero, ≤ 0 o fuera de rango seguro → `null`.
 */
export function canonizarCodigo(v: unknown): string | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
  if (typeof v !== "string" || !JSON_VISOR.patronCodigo.test(v)) return null;
  return v.replace(/^0+(?=[0-9])/, "");
}

/** ¿`v` es un `codMensaje` YA en su forma canónica? Lo que entra desde fuera (abrir, cursor) debe serlo; si no, `ErrorDatos`. */
export const esCodigoCanonico = (v: unknown): v is string => typeof v === "string" && canonizarCodigo(v) === v;

/**
 * (T13) Leído en SUNAT a partir de `indEstado`, fallando cerrado: SOLO el número exacto `INDICADOR_LEIDO` es leído; cualquier
 * otro valor o tipo (otro número, texto, `null`, arreglo…) es no leído. Si el campo FALTA, `formato` (no se inventa nada).
 */
function leidoDe(o: Objeto): boolean {
  if (!Object.prototype.hasOwnProperty.call(o, JSON_VISOR.campos.leido)) throw formato();
  return o[JSON_VISOR.campos.leido] === INDICADOR_LEIDO;
}

function fila(v: unknown): FilaVisor {
  const c = JSON_VISOR.campos;
  if (!esObjeto(v)) throw formato();
  const cod = canonizarCodigo(propio(v, c.codigo));
  if (cod === null) throw formato();
  const asunto = texto(propio(v, c.asunto), JSON_VISOR.maxTexto);
  const remitente = texto(propio(v, c.remitente), JSON_VISOR.maxTexto);
  const fechaCruda = texto(propio(v, c.fecha), JSON_VISOR.maxFecha);
  // El leído en SUNAT es obligatorio: sin él no se sabe si abrirlo lo marcaría (plan «Leído en SUNAT»).
  const leido = leidoDe(v);
  const adjuntos = entero(propio(v, c.adjuntos), 0, JSON_VISOR.maxCantidadAdjuntos);
  const fecha = fechaLima(fechaCruda);
  return {
    meta: {
      idSunat: cod,
      asunto,
      remitente,
      fecha: fecha?.iso ?? fechaCruda,
      codigoTipo: null,
      leidoEnSunat: leido,
      adjuntos: [],
      // T14-2: el conteo declarado llega al puerto (los nombres solo vienen con el detalle, P-1: no se inventan).
      adjuntosDeclarados: adjuntos,
    },
    ms: fecha?.ms ?? null,
    adjuntos,
  };
}

/** Entero opcional: ausente o `null` → `null`; si viene, entero en rango (si no, `formato`). */
function enteroOpcional(v: unknown, min: number, max: number): number | null {
  return v === undefined || v === null ? null : entero(v, min, max);
}

/**
 * Valida una respuesta de `listNotiMenPag` de la bandeja y página esperadas (la página la fija quien pidió: SOL real
 * manda `page: null`). Cualquier desvío → `formato` (la página entera se descarta): campos faltantes o de otro tipo,
 * claves prohibidas, código fuera de patrón, textos con control, más filas que el tope, contadores imposibles, un
 * `estadoRespuesta` no vacío, otra página, o fechas que no vienen de la más reciente a la más antigua.
 * Última página [I]: sin filas, o `pagina >= total` (convención jqGrid: `total` = páginas). El tamaño de página no se
 * supone: es el que trae cada respuesta.
 */
export function leerListado(texto_: string, esperado: { tipoMsj: TipoMsj; pagina: number }): PaginaVisor {
  const c = JSON_VISOR.campos;
  const v = parsearJson(texto_);
  if (!esObjeto(v)) throw formato();
  const estado = propio(v, c.estado);
  if (estado !== undefined && estado !== null && estado !== "") throw formato();
  const paginaDeclarada = enteroOpcional(propio(v, c.pagina), 0, JSON_VISOR.maxPaginas);
  if (paginaDeclarada !== null && paginaDeclarada !== esperado.pagina) throw formato();
  const tipo = propio(v, "tipoMsj");
  if (tipo !== undefined && tipo !== esperado.tipoMsj && tipo !== String(esperado.tipoMsj)) throw formato();
  const totalPaginas = entero(propio(v, c.totalPaginas), 0, JSON_VISOR.maxPaginas);
  entero(propio(v, c.totalRegistros), 0, JSON_VISOR.maxPaginas * JSON_VISOR.maxFilas);
  enteroOpcional(propio(v, c.paginaInicio), 0, JSON_VISOR.maxPaginas);
  enteroOpcional(propio(v, c.paginaFin), 0, JSON_VISOR.maxPaginas);
  const lista = propio(v, c.filas);
  if (!Array.isArray(lista) || lista.length > JSON_VISOR.maxFilas) throw formato();
  const filas = lista.map(fila);
  let previo: number | null = null;
  for (const f of filas) {
    if (f.ms === null) continue;
    if (previo !== null && f.ms > previo) throw formato();
    previo = f.ms;
  }
  const pagina = esperado.pagina;
  return { tipoMsj: esperado.tipoMsj, pagina, totalPaginas, filas, ultima: filas.length === 0 || pagina >= totalPaginas };
}

/** Tope de largo de `url` del detalle. */
const MAX_URL_DETALLE = 4096;
/** Tope de elementos de `listAttach` (con nombre o vacíos). */
const MAX_LIST_ATTACH = 2 * JSON_VISOR.maxAdjuntos;

/** Un elemento de `listAttach`: con `nomArchivo` no vacío es un adjunto; si no, se ignora (SOL real trae uno casi vacío). */
function adjuntoDetalle(a: unknown): AdjuntoDetalle | null {
  const c = JSON_VISOR.detalle;
  if (!esObjeto(a)) throw formato();
  const nom = propio(a, c.nombreAdjunto);
  if (nom === undefined || nom === null) return null;
  if (typeof nom !== "string") throw formato();
  if (nom.trim() === "") return null;
  const nombre = texto(nom, JSON_VISOR.maxTexto);
  const tam = propio(a, c.tamanoAdjunto);
  if (tam !== undefined && tam !== null && (typeof tam !== "number" || !Number.isFinite(tam) || tam < 0)) throw formato();
  const num = propio(a, c.idAdjunto);
  if (num !== undefined && num !== null && (typeof num !== "number" || !Number.isSafeInteger(num) || num < 0)) throw formato();
  return { id: typeof num === "number" ? String(num) : "", nombre, tamanoKb: typeof tam === "number" ? tam : null };
}

/**
 * (P-1) Valida el detalle de `codMensaje` con la forma real (T13). Falla cerrado (`formato`) si falta `updateLeido` (o no es
 * booleano), si `msjMensaje` o `url` no son texto/`null`, si `listAttach` no es arreglo/`null` o algún adjunto con nombre no
 * tiene forma, o si `codMensaje` viene y no es el pedido. Lo demás (`codUsuario`, `nombUsuario`, `countNotiMen`…) no se lee.
 */
export function leerDetalle(texto_: string, codMensaje: string): DetalleVisor {
  const c = JSON_VISOR.detalle;
  const v = parsearJson(texto_);
  if (!esObjeto(v)) throw formato();
  // SOL real manda `codMensaje: null`; si alguna vez viene, debe ser el pedido (forma canónica, R2-H1).
  const cod = propio(v, c.codigo);
  if (cod !== undefined && cod !== null && canonizarCodigo(cod) !== codMensaje) throw formato();
  const actualiza = propio(v, c.actualizaLeido);
  if (typeof actualiza !== "boolean") throw formato();
  const msj = propio(v, c.mensaje);
  if (msj !== undefined && msj !== null && (typeof msj !== "string" || msj.includes("\u0000"))) throw formato();
  const url = propio(v, c.url);
  if (url !== undefined && url !== null && (typeof url !== "string" || url.length > MAX_URL_DETALLE)) throw formato();
  const lista = propio(v, c.adjuntos) ?? [];
  if (!Array.isArray(lista) || lista.length > MAX_LIST_ATTACH) throw formato();
  const adjuntos = lista.map(adjuntoDetalle).filter((a): a is AdjuntoDetalle => a !== null);
  if (adjuntos.length > JSON_VISOR.maxAdjuntos) throw formato();
  return {
    mensaje: typeof msj === "string" ? msj : "",
    url: typeof url === "string" && url.trim() !== "" ? url : null,
    updateLeido: actualiza,
    adjuntos,
  };
}

/**
 * Clase de la `url` del detalle respecto del visor (`origenVisor`) y del mensaje pedido. Solo `usable` se pide (gendoc, con
 * el permiso de una sola vez): mismo origen que el visor (así viajan sus cookies), host de SUNAT por HTTPS (o 127.0.0.1 si el
 * visor es el de pruebas), ruta exacta `RUTAS_VISOR.contenido` y un solo `codigoMensaje`, igual al pedido; ningún parámetro
 * que nombre otra lectura. Lo demás no se pide (el contenido queda en `msjMensaje`). Pura; el contrato imprime la clase.
 */
export type ClaseUrlContenido = "vacia" | "invalida" | "ajena" | "otro_origen_sunat" | "otra_ruta" | "otros_parametros" | "usable";

export function clasificarUrlContenido(
  url: string | null,
  origenVisor: string,
  codMensaje: string,
): { clase: ClaseUrlContenido; href: string | null } {
  if (url === null || url.trim() === "") return { clase: "vacia", href: null };
  let base: URL;
  let u: URL;
  try {
    base = new URL(origenVisor);
    u = new URL(url, base);
  } catch {
    return { clase: "invalida", href: null };
  }
  const pruebas = base.hostname === HOST_PRUEBAS;
  if (!urlPermitida(u.href, pruebas)) return { clase: "ajena", href: null };
  if (u.origin !== base.origin) return { clase: "otro_origen_sunat", href: null };
  if (u.pathname !== RUTAS_VISOR.contenido) return { clase: "otra_ruta", href: null };
  const parametros = parametrosConsulta(u);
  if (parametros === null) return { clase: "otros_parametros", href: null };
  const nombre = `${PARAMETROS_VISOR.codigo.toLowerCase()}=`;
  const codigos = parametros.filter((p) => p.startsWith(nombre)).map((p) => p.slice(nombre.length));
  const otraLectura = parametros.some((p) => PATRON_LECTURAS.test(p));
  if (codigos.length !== 1 || codigos[0] !== codMensaje || otraLectura) return { clase: "otros_parametros", href: null };
  u.hash = "";
  return { clase: "usable", href: u.href };
}
