/**
 * `HttpSireEscritura` (spec 032): el puerto `SireEscritura` contra la API del SIRE. Reemplazo de la propuesta por TUS
 * (`tus.ts`), aceptar y registrar el preliminar por `POST`, y la consulta de tickets y del reporte de errores por `GET` con
 * `transporte` (041). No reintenta nada por su cuenta (R-3), no conserva el token y nunca habla con el host de seguridad.
 * Sin logger: errores con mensaje fijo y `detalle` literal (CA-11). T21b (D-32): `observarForma` recibe UNA forma por escritura
 * (operación, código HTTP de cada paso y de dónde salió el ticket), solo enumerados y números; quien la registra es el worker.
 * T22b (D-33): `observarRechazo` recibe, DESPUÉS de esa forma, la forma del cuerpo de cada 422 (`rechazo.ts`), sin valores.
 * T23 (D-36): el ticket del 2xx se lee también como número JSON, anidado un nivel, con otro nombre común o de una cabecera con esos
 * nombres (`ticketDeRespuesta`); `observarExito` recibe, al final, la forma de ese 2xx (sin valores).
 */
import { z } from "zod";
import { ErrorCredencial, ErrorDatos, ErrorDatosSire, ErrorEnvioIncierto, ErrorEnvioRechazado, ErrorPortalSire } from "../errores.js";
import type {
  ArchivoReporteSire,
  BusquedaTicketSire,
  EstadoTicketSire,
  LibroSire,
  SireEscritura,
  SolicitudOperacionSire,
  SolicitudReemplazo,
  TicketSire,
  TokenSire,
} from "../puertos.js";
import {
  COD_LIBRO,
  COD_NO_DOMICILIADOS,
  COD_PROCESO_UPLOAD,
  GRAMATICA_NOMBRE_PLANO,
  GRAMATICA_PERIODO,
  GRAMATICA_RUC,
  GRAMATICA_TICKET,
  LIBRO_EN_NOMBRE,
  MAX_BYTES_JSON,
  MAX_BYTES_ZIP,
  RUTA_ARCHIVO,
  RUTA_TICKET,
  RUTA_UPLOAD_PROPUESTA,
  TIMEOUT_API_MS,
  TIMEOUT_DESCARGA_MS,
  TIMEOUT_SUBIDA_MS,
  armarUrl,
  rutaAceptarPropuesta,
  rutaRegistrarPreliminar,
} from "./endpoints.js";
import { origenes, type OpcionesHttpSire } from "./sire-auth.http.js";
import { jsonDeBytes } from "./texto-json.js";
import { pedir } from "./transporte.js";
import { formaCuerpoExito, type FormaCuerpoExito, type FormaCuerpoRechazo } from "./rechazo.js";
import { avisarExito, cabecerasDe, enviarEscritura, errorDeEscritura, esExito, leerConTope, subirTus } from "./tus.js";

export interface OpcionesHttpSireEscritura extends OpcionesHttpSire {
  /** Timeout de cada petición de la subida TUS (por defecto 120 s). */
  timeoutSubidaMs?: number;
  /** T21b (D-32): forma de cada escritura, para el log del piloto (P-4, CA-9). Un observador que lanza no cambia el resultado. */
  observarForma?: (forma: FormaEscrituraSire) => void;
  /** T22b (D-33): forma del cuerpo de cada 422 de una escritura, sin valores. Un observador que lanza no cambia el resultado. */
  observarRechazo?: (forma: FormaRechazoSire) => void;
  /** T23 (D-36): forma de la respuesta 2xx que trae el ticket, sin valores. Un observador que lanza no cambia el resultado. */
  observarExito?: (forma: FormaExitoSire) => void;
}

/** Paso HTTP de una escritura: la creación y el `PATCH` de la subida TUS, o el `POST` de aceptar o de registrar el preliminar. */
export type PasoEscrituraSire = "creacion" | "parche" | "aceptar" | "preliminar";

/**
 * Forma de UNA escritura (T21b, D-32): la operación, el código HTTP de cada paso que salió (`null` = sin respuesta: corte o
 * timeout) y de dónde salió el ticket. Por construcción no lleva token, cuerpo, URL, RUC, ticket ni nombre de archivo.
 */
export interface FormaEscrituraSire {
  operacion: "reemplazar" | "aceptar" | "preliminar";
  pasos: Array<{ paso: PasoEscrituraSire; http: number | null }>;
  ticket: "cuerpo" | "cabecera" | "ninguno";
}

/**
 * Forma del cuerpo de UN 422 de una escritura (T22b, D-33): la operación, el paso que lo recibió y `FormaCuerpoRechazo` (tipo sin
 * parámetros, bytes, si es JSON, nombres de claves y códigos). Por construcción no lleva mensajes, textos, URL, token, RUC ni archivo.
 */
export interface FormaRechazoSire extends FormaCuerpoRechazo {
  operacion: FormaEscrituraSire["operacion"];
  fase: PasoEscrituraSire;
}

/**
 * Forma de la respuesta 2xx de una escritura (T23, D-36): la operación, el paso que la recibió (`parche`, `aceptar` o `preliminar`)
 * y `FormaCuerpoExito` (tipo sin parámetros, bytes, si es JSON, nombres de claves de primer nivel y nombres de cabeceras). Por
 * construcción no lleva valores: ni ticket, ni token, ni RUC, ni nombre de archivo.
 */
export interface FormaExitoSire extends FormaCuerpoExito {
  operacion: FormaEscrituraSire["operacion"];
  fase: Exclude<PasoEscrituraSire, "creacion">;
}

/** Tope de páginas de `consultaestadotickets` al buscar un envío por nombre (20 registros por página). */
const MAX_PAGINAS_BUSQUEDA = 10;
const POR_PAGINA = 20;
/** Tope de reportes que se aceptan de un ticket con errores. */
const MAX_REPORTES = 20;
const GRAMATICA_COD_TIPO = /^[A-Za-z0-9]{1,10}$/;
/** Código de estado que se guarda en `envio_sire.cod_estado_sunat` (mismo CHECK que la BD). */
const GRAMATICA_COD_ESTADO = /^[0-9A-Za-z]{1,8}$/;

const codTipo = z.string().nullable().optional();
const esquemaArchivo = z.object({
  nomArchivoReporte: z.unknown(),
  // El portal escribe `codTipoAchivoReporte` (sin «r»); algunas versiones, `codTipoArchivoReporte`.
  codTipoAchivoReporte: codTipo,
  codTipoArchivoReporte: codTipo,
});
const esquemaRegistro = z.object({
  numTicket: z.string(),
  codEstadoProceso: z.string(),
  codProceso: z.string().optional(),
  archivoReporte: z.array(z.unknown()).nullable().optional(),
});
const esquemaCuerpo = z.object({
  registros: z.array(z.unknown()),
  paginacion: z.object({ totalRegistros: z.number().int().nonnegative().optional() }).partial().optional(),
});
const conNumTicket = z.object({ numTicket: z.string() });
const conNombreImportacion = z.object({ numTicket: z.string(), nomArchivoImportacion: z.string() });
const EN_PROCESO = new Set(["01", "02", "05"]);
const SIN_ERRORES = new Set(["04", "06"]);

type Registro = z.infer<typeof esquemaRegistro>;

export class HttpSireEscritura implements SireEscritura {
  private readonly fetch: typeof fetch | undefined;
  private readonly origen: string;
  private readonly timeoutSubidaMs: number;
  private readonly observarForma: ((forma: FormaEscrituraSire) => void) | undefined;
  private readonly observarRechazo: ((forma: FormaRechazoSire) => void) | undefined;
  private readonly observarExito: ((forma: FormaExitoSire) => void) | undefined;

  constructor(o: OpcionesHttpSireEscritura = {}) {
    this.fetch = o.fetch;
    this.origen = origenes(o).sire;
    this.timeoutSubidaMs = o.timeoutSubidaMs ?? TIMEOUT_SUBIDA_MS;
    this.observarForma = o.observarForma;
    this.observarRechazo = o.observarRechazo;
    this.observarExito = o.observarExito;
  }

  async reemplazarPropuesta(token: TokenSire, s: SolicitudReemplazo): Promise<TicketSire> {
    validarOperacion(s);
    if (!(s.zip instanceof Uint8Array) || s.zip.byteLength === 0) throw new ErrorDatos();
    if (typeof s.nombreArchivo !== "string" || !nombreOficialCoherente(s)) throw new ErrorDatos();
    const forma: FormaEscrituraSire = { operacion: "reemplazar", pasos: [], ticket: "ninguno" };
    const rechazos: FormaRechazoSire[] = [];
    const exitos: FormaExitoSire[] = [];
    try {
      return await this.subir(token, s, forma, rechazos, exitos);
    } finally {
      this.emitir(forma, rechazos, exitos);
    }
  }

  private async subir(
    token: TokenSire,
    s: SolicitudReemplazo,
    forma: FormaEscrituraSire,
    rechazos: FormaRechazoSire[],
    exitos: FormaExitoSire[],
  ): Promise<TicketSire> {
    const r = await subirTus({
      urlCreacion: `${this.origen}${RUTA_UPLOAD_PROPUESTA}`,
      token: tokenDe(token),
      metadatos: [
        ["filename", s.nombreArchivo],
        ["filetype", "application/zip"],
        ["numRuc", s.ruc],
        ["perTributario", s.periodo],
        ["codOrigenEnvio", "2"],
        ["codProceso", COD_PROCESO_UPLOAD[s.libro]],
        ["codTipoCorrelativo", "01"],
        ["nomArchivoImportacion", s.nombreArchivo],
        ["codLibro", COD_LIBRO[s.libro]],
      ],
      cuerpo: s.zip,
      timeoutMs: this.timeoutSubidaMs,
      alResponder: (paso, http) => void forma.pasos.push({ paso, http }),
      alRechazo: (fase, x) => void rechazos.push({ operacion: "reemplazar", fase, ...x }),
      alExito: (x) => void exitos.push({ operacion: "reemplazar", fase: "parche", ...x }),
      ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
    });
    // P-4 (T23): el ticket sale del cuerpo JSON o de una cabecera (`ticketDeRespuesta`). El ZIP ya salió: sin ticket legible, o
    // con dos distintos, no hay nada que seguir → incierto.
    const t = ticketDeRespuesta(jsonDeBytes(r.cuerpo, r.cabeceras["content-type"] ?? null), r.cabeceras);
    if (t === null) throw new ErrorEnvioIncierto();
    forma.ticket = t.origen;
    return { numTicket: t.numTicket };
  }

  async aceptarPropuesta(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire> {
    validarOperacion(s);
    return this.operacion(token, rutaAceptarPropuesta(s.libro, s.periodo), "aceptar");
  }

  async registrarPreliminar(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire | { requiereNoDomiciliados: true }> {
    validarOperacion(s);
    try {
      return await this.operacion(token, rutaRegistrarPreliminar(s.libro, s.periodo), "preliminar");
    } catch (e) {
      if (e instanceof ErrorEnvioRechazado && e.errores.some((x) => COD_NO_DOMICILIADOS.includes(x.cod))) {
        return { requiereNoDomiciliados: true };
      }
      throw e;
    }
  }

  async consultarTicket(token: TokenSire, s: { periodo: string; numTicket: string }): Promise<EstadoTicketSire> {
    validarPeriodo(s.periodo);
    if (typeof s.numTicket !== "string" || !GRAMATICA_TICKET.test(s.numTicket)) throw new ErrorDatos();
    return estadoDe(await this.registroDelTicket(token, s.periodo, s.numTicket));
  }

  async buscarTicketPorArchivo(token: TokenSire, s: BusquedaTicketSire): Promise<TicketSire | null> {
    validarPeriodo(s.periodo);
    if (!nombrePlano(s.nomArchivoImportacion)) throw new ErrorDatos();
    const excluidos = ticketsExcluidos(s.excluirTickets);
    // D-8: el nombre oficial se repite entre envíos del mismo periodo y libro; se revisan TODAS las páginas aunque ya haya una.
    // D-28 (H-032-2-5): un `null` («sin coincidencia», habilita «Reenviar») solo con la revisión completa: cada página trae
    // `paginacion.totalRegistros`, el mismo total en todas, y exactamente los registros que le tocan (20, o el resto en la última).
    // Sin total, total cambiante, página corta, vacía o de más antes del total → `ErrorPortalSire` (no se afirma nada).
    const coincidencias = new Set<string>();
    let totalAnunciado: number | null = null;
    for (let pagina = 1; pagina <= MAX_PAGINAS_BUSQUEDA; pagina++) {
      const cuerpo = await this.consultar(token, {
        perIni: s.periodo,
        perFin: s.periodo,
        page: String(pagina),
        perPage: String(POR_PAGINA),
      });
      const c = esquemaCuerpo.safeParse(cuerpo);
      if (!c.success) throw new ErrorPortalSire("respuesta_inesperada");
      for (const reg of c.data.registros) {
        const r = conNombreImportacion.safeParse(reg);
        if (r.success && r.data.nomArchivoImportacion === s.nomArchivoImportacion) {
          if (!GRAMATICA_TICKET.test(r.data.numTicket)) throw new ErrorPortalSire("respuesta_inesperada");
          if (!excluidos.has(r.data.numTicket)) coincidencias.add(r.data.numTicket);
        }
      }
      const total = c.data.paginacion?.totalRegistros;
      if (total === undefined || (totalAnunciado !== null && total !== totalAnunciado)) throw new ErrorPortalSire("respuesta_inesperada");
      totalAnunciado = total;
      const esperados = Math.max(0, Math.min(POR_PAGINA, total - (pagina - 1) * POR_PAGINA));
      if (c.data.registros.length !== esperados) throw new ErrorPortalSire("respuesta_inesperada");
      if (pagina * POR_PAGINA >= total) return unicaCoincidencia(coincidencias);
    }
    // Sin revisar todo no se puede afirmar que no llegó (un `null` permitiría reenviar).
    throw new ErrorPortalSire("respuesta_inesperada");
  }

  async descargarReporte(
    token: TokenSire,
    s: { periodo: string; numTicket: string; reporte: ArchivoReporteSire },
  ): Promise<Uint8Array> {
    const nombre = s.reporte?.nombre;
    if (!nombrePlano(nombre)) throw new ErrorPortalSire("nombre_archivo");
    validarPeriodo(s.periodo);
    if (typeof s.numTicket !== "string" || !GRAMATICA_TICKET.test(s.numTicket)) throw new ErrorDatos();
    const cod = s.reporte.codTipo;
    if (cod !== null && (typeof cod !== "string" || !GRAMATICA_COD_TIPO.test(cod))) throw new ErrorDatos();

    // El reporte debe ser uno de los del ticket (no se descarga un nombre arbitrario); de ahí sale también `codProceso`.
    const reg = await this.registroDelTicket(token, s.periodo, s.numTicket);
    if (!reportesDe(reg).some((x) => x.nombre === nombre)) throw new ErrorDatosSire("respuesta_ajena");
    const parametros: Record<string, string> = {
      nomArchivoReporte: nombre,
      // El portal espera el texto «null» cuando el ticket no trae tipo (041).
      codTipoArchivoReporte: cod ?? "null",
      perTributario: s.periodo,
    };
    if (reg.codProceso !== undefined && /^\d{1,6}$/.test(reg.codProceso)) parametros["codProceso"] = reg.codProceso;
    parametros["numTicket"] = s.numTicket;
    const r = await pedir({
      url: armarUrl(this.origen, RUTA_ARCHIVO, parametros),
      metodo: "GET",
      cabeceras: { authorization: `Bearer ${tokenDe(token)}` },
      contexto: "descarga",
      timeoutMs: TIMEOUT_DESCARGA_MS,
      maxBytes: MAX_BYTES_ZIP,
      ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
    });
    return r.cuerpo;
  }

  // ── Apoyo ───────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * `POST` de aceptar o registrar el preliminar: UNA petición, sin reintento; el ticket sale del cuerpo o de una cabecera (T23).
   * Deja UNA forma (D-32) y, si fue 2xx, la forma de la respuesta (T23).
   */
  private async operacion(token: TokenSire, ruta: string, paso: "aceptar" | "preliminar"): Promise<TicketSire> {
    const t = tokenDe(token);
    const forma: FormaEscrituraSire = { operacion: paso, pasos: [], ticket: "ninguno" };
    const rechazos: FormaRechazoSire[] = [];
    const exitos: FormaExitoSire[] = [];
    try {
      let r: Response;
      try {
        r = await enviarEscritura(
          this.fetch ?? globalThis.fetch,
          `${this.origen}${ruta}`,
          { method: "POST", headers: { authorization: `Bearer ${t}`, accept: "application/json" } },
          TIMEOUT_API_MS,
        );
      } catch (e) {
        forma.pasos.push({ paso, http: null });
        throw e;
      }
      forma.pasos.push({ paso, http: r.status });
      if (!esExito(r.status)) {
        throw await errorDeEscritura(r, t, "operacion", (x) => void rechazos.push({ operacion: paso, fase: paso, ...x }));
      }
      const cabeceras = cabecerasDe(r);
      const contentType = r.headers.get("content-type");
      const cuerpo = await leerConTope(r, MAX_BYTES_JSON);
      const json = jsonDeBytes(cuerpo, contentType);
      avisarExito((x) => void exitos.push({ operacion: paso, fase: paso, ...x }), formaCuerpoExito(contentType, cuerpo, json, Object.keys(cabeceras)));
      // Un cuerpo que pasó del tope podría traer otro ticket: no se elige la cabecera a ciegas.
      const ticket = cuerpo === null ? null : ticketDeRespuesta(json, cabeceras);
      if (ticket === null) throw new ErrorEnvioIncierto();
      forma.ticket = ticket.origen;
      return { numTicket: ticket.numTicket };
    } finally {
      this.emitir(forma, rechazos, exitos);
    }
  }

  /**
   * Entrega una copia de la forma y, después, la de cada 422 (T22b) y la de cada 2xx (T23) a sus observadores; su fallo no cambia
   * el resultado de la escritura.
   */
  private emitir(forma: FormaEscrituraSire, rechazos: readonly FormaRechazoSire[], exitos: readonly FormaExitoSire[]): void {
    if (this.observarForma !== undefined) {
      try {
        this.observarForma({ operacion: forma.operacion, pasos: forma.pasos.map((p) => ({ ...p })), ticket: forma.ticket });
      } catch {
        // el observador solo mira
      }
    }
    if (this.observarRechazo !== undefined) {
      for (const x of rechazos) {
        try {
          this.observarRechazo({ ...x, claves: [...x.claves], clavesItem: [...x.clavesItem], codigos: [...x.codigos] });
        } catch {
          // el observador solo mira
        }
      }
    }
    if (this.observarExito === undefined) return;
    for (const x of exitos) {
      try {
        this.observarExito({ ...x, claves: [...x.claves], cabeceras: [...x.cabeceras] });
      } catch {
        // el observador solo mira
      }
    }
  }

  private async consultar(token: TokenSire, parametros: Record<string, string>): Promise<unknown> {
    const r = await pedir({
      url: armarUrl(this.origen, RUTA_TICKET, parametros),
      metodo: "GET",
      cabeceras: { authorization: `Bearer ${tokenDe(token)}`, accept: "application/json" },
      contexto: "api",
      timeoutMs: TIMEOUT_API_MS,
      maxBytes: MAX_BYTES_JSON,
      ...(this.fetch === undefined ? {} : { fetch: this.fetch }),
    });
    // T22c (D-34): BOM, UTF-8 estricto, `charset` declarado o windows-1252; lo que no es JSON es un cambio del portal.
    const cuerpo = jsonDeBytes(r.cuerpo, r.cabeceras["content-type"] ?? null);
    if (cuerpo === undefined) throw new ErrorPortalSire("respuesta_inesperada");
    return cuerpo;
  }

  /** Registro del ticket por `numTicket` EXACTO (nunca `registros[0]`). */
  private async registroDelTicket(token: TokenSire, periodo: string, numTicket: string): Promise<Registro> {
    const cuerpo = await this.consultar(token, { perIni: periodo, perFin: periodo, page: "1", perPage: String(POR_PAGINA), numTicket });
    const c = esquemaCuerpo.safeParse(cuerpo);
    if (!c.success) throw new ErrorPortalSire("respuesta_inesperada");
    let algunoIlegible = false;
    for (const reg of c.data.registros) {
      const n = conNumTicket.safeParse(reg);
      if (!n.success) {
        algunoIlegible = true;
        continue;
      }
      if (n.data.numTicket === numTicket) {
        const r = esquemaRegistro.safeParse(reg);
        if (!r.success) throw new ErrorPortalSire("respuesta_inesperada");
        return r.data;
      }
    }
    // Un registro sin `numTicket` legible podría ser el nuestro: la respuesta no se entiende.
    if (algunoIlegible) throw new ErrorPortalSire("respuesta_inesperada");
    throw new ErrorDatosSire("respuesta_ajena");
  }
}

// ── Funciones puras ─────────────────────────────────────────────────────────────────────────────────────────

function estadoDe(reg: Registro): EstadoTicketSire {
  const cod = reg.codEstadoProceso;
  if (EN_PROCESO.has(cod)) return { estado: "en_proceso", codigo: cod as "01" | "02" | "05" };
  if (SIN_ERRORES.has(cod)) return { estado: "sin_errores", codigo: cod as "04" | "06" };
  if (cod === "03") return { estado: "con_errores", reportes: reportesDe(reg) };
  // T21b (D-32): el código desconocido se devuelve solo si es legible (la misma gramática que admite `cod_estado_sunat`).
  return GRAMATICA_COD_ESTADO.test(cod) ? { estado: "desconocido", codigo: cod } : { estado: "desconocido" };
}

/**
 * Reportes del ticket con nombre plano (los hostiles se descartan: nunca se piden ni se guardan) y tipo legible (si no,
 * `null`), hasta `MAX_REPORTES`, sin repetidos.
 */
function reportesDe(reg: Registro): ArchivoReporteSire[] {
  const r: ArchivoReporteSire[] = [];
  const vistos = new Set<string>();
  for (const a of reg.archivoReporte ?? []) {
    if (r.length >= MAX_REPORTES) break;
    const p = esquemaArchivo.safeParse(a);
    if (!p.success) continue;
    const nombre = p.data.nomArchivoReporte;
    if (!nombrePlano(nombre) || vistos.has(nombre)) continue;
    vistos.add(nombre);
    const tipo = p.data.codTipoAchivoReporte ?? p.data.codTipoArchivoReporte ?? null;
    r.push({ nombre, codTipo: tipo !== null && GRAMATICA_COD_TIPO.test(tipo) ? tipo : null });
  }
  return r;
}

function nombrePlano(nombre: unknown): nombre is string {
  return typeof nombre === "string" && GRAMATICA_NOMBRE_PLANO.test(nombre) && !nombre.includes("..");
}

function validarPeriodo(periodo: unknown): void {
  if (typeof periodo !== "string" || !GRAMATICA_PERIODO.test(periodo)) throw new ErrorDatos();
}

function validarOperacion(s: SolicitudOperacionSire): void {
  if (
    typeof s !== "object" ||
    s === null ||
    typeof s.ruc !== "string" ||
    !GRAMATICA_RUC.test(s.ruc) ||
    (s.libro !== "compras" && s.libro !== "ventas")
  ) {
    throw new ErrorDatos();
  }
  validarPeriodo(s.periodo);
}

/** `LE{ruc}{periodo}00{080400|140400}021{0|1}12.zip` (043) del mismo RUC, periodo y libro. */
function nombreOficialCoherente(s: { ruc: string; periodo: string; libro: LibroSire; nombreArchivo: string }): boolean {
  const base = `LE${s.ruc}${s.periodo}00${LIBRO_EN_NOMBRE[s.libro]}021`;
  return s.nombreArchivo === `${base}012.zip` || s.nombreArchivo === `${base}112.zip`;
}

/** El token va en `Authorization`: vacío o con caracteres no visibles → `ErrorCredencial` sin petición. */
function tokenDe(token: TokenSire): string {
  const t = token?.token;
  if (typeof t !== "string" || !/^[\x21-\x7E]+$/.test(t)) throw new ErrorCredencial();
  return t;
}

/** T23 (D-36): nombres del ticket en el cuerpo (raíz o un nivel abajo) y en las cabeceras, sin distinguir mayúsculas. */
const NOMBRES_TICKET: ReadonlySet<string> = new Set(["numticket", "ticket", "nroticket", "numeroticket"]);

/**
 * Ticket legible: texto con `GRAMATICA_TICKET`, o número JSON entero seguro no negativo, normalizado a texto de solo dígitos (un
 * número que pasó de 2^53 ya perdió dígitos al parsear: no se usa). Otra cosa → `null`.
 */
function ticketValido(valor: unknown): string | null {
  if (typeof valor === "number") return Number.isSafeInteger(valor) && valor >= 0 ? String(valor) : null;
  return typeof valor === "string" && GRAMATICA_TICKET.test(valor) ? valor : null;
}

function ticketsDeObjeto(o: object, salida: Set<string>): void {
  for (const [k, v] of Object.entries(o)) {
    if (!NOMBRES_TICKET.has(k.toLowerCase())) continue;
    const t = ticketValido(v);
    if (t !== null) salida.add(t);
  }
}

const esObjetoPlano = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * T23 (H-T23-1, D-36): ticket de la respuesta 2xx de una escritura. Del cuerpo JSON (T22c: decodificación tolerante): claves
 * `numTicket|ticket|nroTicket|numeroTicket` en la raíz o en un objeto de la raíz (`{data:{numTicket}}`); de las cabeceras con esos
 * nombres. Dos valores distintos (en el cuerpo, en las cabeceras o entre ambos) → ambiguo (`null`); ninguno → `null`. Con valor en
 * el cuerpo el origen es `cuerpo` (aunque la cabecera repita el mismo); si no, `cabecera`.
 */
function ticketDeRespuesta(
  cuerpo: unknown,
  cabeceras: Readonly<Record<string, string>>,
): { numTicket: string; origen: "cuerpo" | "cabecera" } | null {
  const deCuerpo = new Set<string>();
  if (esObjetoPlano(cuerpo)) {
    ticketsDeObjeto(cuerpo, deCuerpo);
    for (const v of Object.values(cuerpo)) if (esObjetoPlano(v)) ticketsDeObjeto(v, deCuerpo);
  }
  const deCabecera = new Set<string>();
  ticketsDeObjeto(cabeceras, deCabecera);
  const todos = new Set([...deCuerpo, ...deCabecera]);
  const [numTicket] = todos;
  if (todos.size !== 1 || numTicket === undefined) return null;
  return { numTicket, origen: deCuerpo.size > 0 ? "cuerpo" : "cabecera" };
}

/** `excluirTickets` opcional (D-8): arreglo de textos; otra cosa es un error de entrada (sin petición). */
function ticketsExcluidos(v: unknown): ReadonlySet<string> {
  if (v === undefined) return new Set();
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new ErrorDatos();
  return new Set(v as string[]);
}

/** D-8: 0 → `null`; 1 → ese ticket; ≥ 2 → ambiguo (`ErrorPortalSire`, no se afirma nada). */
function unicaCoincidencia(coincidencias: ReadonlySet<string>): TicketSire | null {
  if (coincidencias.size > 1) throw new ErrorPortalSire("respuesta_inesperada");
  const [numTicket] = coincidencias;
  return numTicket === undefined ? null : { numTicket };
}
