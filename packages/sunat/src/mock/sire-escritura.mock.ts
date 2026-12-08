import { zipSync } from "fflate";
import { ErrorCredencial, ErrorDatos, ErrorEnvioIncierto, ErrorEnvioRechazado, ErrorPortalSire, ErrorTransitorio, ErrorTransitorioSire } from "../errores.js";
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

/**
 * Mock de `SireEscritura` (spec 032; `SIRE_ESCRITURA=mock`), análogo a `MockSireApiClient`: en memoria, determinista, sin
 * red y sin dormir. No conserva el token ni los bytes del ZIP (solo su cantidad).
 *
 * Orden de validación: entrada → `ErrorDatos`; token vacío → `ErrorCredencial`; `fallar()`; centinela por el último dígito
 * del RUC (7 `ErrorTransitorio`, 8 `ErrorDatos`, 9 `ErrorCredencial`; y 6, solo en `reemplazarPropuesta` = la creación TUS: un 422 de
 * SUNAT con lista de errores, `ErrorEnvioRechazado` con 1024 «previamente enviado» y 1044 «nombre»: el worker lo cierra
 * `rechazado`, CA-7). `fallar("incierto")` lanza `ErrorEnvioIncierto` sin
 * recibir el archivo; `fallar("incierto_recibido")` lo lanza pero el envío SÍ queda recibido. Los dos solo afectan a
 * `reemplazarPropuesta`.
 */
export type ModoFalloEscritura = "401" | "timeout" | "5xx" | "datos" | "incierto" | "incierto_recibido";

export interface RegistroEscrituraMock {
  operacion: "reemplazar" | "aceptar" | "preliminar";
  ruc: string;
  periodo: string;
  libro: LibroSire;
  /** Solo `reemplazar`. */
  nombreArchivo?: string;
  /** Solo `reemplazar`: cantidad de bytes del ZIP. */
  bytes?: number;
  /** `null` si `registrarPreliminar` pidió completar no domiciliados. */
  numTicket: string | null;
}

const RUC = /^\d{11}$/;
const PERIODO = /^\d{4}(0[1-9]|1[0-2])$/;
const TICKET = /^[A-Za-z0-9_-]{1,64}$/;
const NOMBRE_PLANO = /^[A-Za-z0-9._-]{1,200}$/;
const LIBRO_EN_NOMBRE: Readonly<Record<LibroSire, string>> = { compras: "080400", ventas: "140400" };
const AVANCE_POR_DEFECTO: readonly EstadoTicketSire[] = [
  { estado: "en_proceso", codigo: "01" },
  { estado: "en_proceso", codigo: "02" },
  { estado: "sin_errores" },
];

interface Guion {
  estados: readonly EstadoTicketSire[];
  consumidos: number;
}

function copiarEstado(e: EstadoTicketSire): EstadoTicketSire {
  return e.estado === "con_errores" ? { estado: "con_errores", reportes: e.reportes.map((r) => ({ ...r })) } : { ...e };
}

export class MockSireEscritura implements SireEscritura {
  private modo: ModoFalloEscritura | null = null;
  private vecesRestantes: number | null = null;
  private readonly noDomiciliados = new Set<string>();
  private readonly guiones = new Map<string, Guion>();
  private proximoGuion: readonly EstadoTicketSire[] | null = null;
  private readonly recibidos: RegistroEscrituraMock[] = [];
  private readonly porRuc = new Map<string, number>();
  private contadorTickets = 0;
  private totalLlamadas = 0;

  /** Llamadas recibidas (todas, también las que fallaron). */
  get llamadas(): number {
    return this.totalLlamadas;
  }

  llamadasDe(ruc: string): number {
    return this.porRuc.get(ruc) ?? 0;
  }

  /** Lo recibido, sin token ni bytes (copias). */
  registro(): RegistroEscrituraMock[] {
    return this.recibidos.map((r) => ({ ...r }));
  }

  /** Fuerza un fallo; sin `veces` dura hasta `fallar(null)`. */
  fallar(modo: ModoFalloEscritura | null, opciones: { veces?: number } = {}): void {
    this.modo = modo;
    this.vecesRestantes = modo === null ? null : (opciones.veces ?? null);
  }

  /** Fija la secuencia de estados de un ticket: cada consulta consume uno y el último se repite. */
  guionarTicket(numTicket: string, ...estados: EstadoTicketSire[]): void {
    if (!TICKET.test(numTicket) || estados.length === 0) throw new Error("guionarTicket: ticket inválido o sin estados");
    this.guiones.set(numTicket, { estados: estados.map(copiarEstado), consumidos: 0 });
  }

  /** Igual que `guionarTicket`, para el ticket del siguiente envío. */
  guionarProximoTicket(...estados: EstadoTicketSire[]): void {
    if (estados.length === 0) throw new Error("guionarProximoTicket: sin estados");
    this.proximoGuion = estados.map(copiarEstado);
  }

  /** `registrarPreliminar` de ese RUC responde `{ requiereNoDomiciliados: true }` (CA-9). */
  marcarNoDomiciliados(ruc: string): void {
    this.noDomiciliados.add(ruc);
  }

  // ── Puerto ───────────────────────────────────────────────────────────────────────────────────────────────

  reemplazarPropuesta(token: TokenSire, s: SolicitudReemplazo): Promise<TicketSire> {
    return this.ejecutar(() => {
      this.contar(s?.ruc);
      validarOperacion(s);
      if (!(s.zip instanceof Uint8Array) || s.zip.byteLength === 0 || !nombreCoherente(s)) throw new ErrorDatos();
      validarToken(token);
      const incierto = this.fallaIncierta();
      if (incierto === "incierto") throw new ErrorEnvioIncierto();
      if (incierto === null) {
        this.fallaComun();
        centinela(s.ruc);
        rechazoPorRuc(s.ruc);
      }
      const numTicket = this.nuevoTicket();
      this.recibidos.push({
        operacion: "reemplazar",
        ruc: s.ruc,
        periodo: s.periodo,
        libro: s.libro,
        nombreArchivo: s.nombreArchivo,
        bytes: s.zip.byteLength,
        numTicket,
      });
      if (incierto === "incierto_recibido") throw new ErrorEnvioIncierto();
      return { numTicket };
    });
  }

  aceptarPropuesta(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire> {
    return this.ejecutar(() => {
      this.prepararOperacion(token, s);
      const numTicket = this.nuevoTicket();
      this.recibidos.push({ operacion: "aceptar", ruc: s.ruc, periodo: s.periodo, libro: s.libro, numTicket });
      return { numTicket };
    });
  }

  registrarPreliminar(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire | { requiereNoDomiciliados: true }> {
    return this.ejecutar<TicketSire | { requiereNoDomiciliados: true }>(() => {
      this.prepararOperacion(token, s);
      if (this.noDomiciliados.has(s.ruc)) {
        this.recibidos.push({ operacion: "preliminar", ruc: s.ruc, periodo: s.periodo, libro: s.libro, numTicket: null });
        return { requiereNoDomiciliados: true };
      }
      const numTicket = this.nuevoTicket();
      this.recibidos.push({ operacion: "preliminar", ruc: s.ruc, periodo: s.periodo, libro: s.libro, numTicket });
      return { numTicket };
    });
  }

  consultarTicket(token: TokenSire, s: { periodo: string; numTicket: string }): Promise<EstadoTicketSire> {
    return this.ejecutar(() => {
      this.contar(undefined);
      validarPeriodo(s?.periodo);
      if (typeof s.numTicket !== "string" || !TICKET.test(s.numTicket)) throw new ErrorDatos();
      validarToken(token);
      this.fallaComun();
      const g = this.guiones.get(s.numTicket);
      if (g === undefined) throw new ErrorDatos();
      const e = g.estados[Math.min(g.consumidos, g.estados.length - 1)]!;
      g.consumidos += 1;
      return copiarEstado(e);
    });
  }

  buscarTicketPorArchivo(token: TokenSire, s: BusquedaTicketSire): Promise<TicketSire | null> {
    return this.ejecutar(() => {
      this.contar(undefined);
      validarPeriodo(s?.periodo);
      if (!nombrePlano(s.nomArchivoImportacion)) throw new ErrorDatos();
      const ex = s.excluirTickets;
      if (ex !== undefined && (!Array.isArray(ex) || ex.some((x) => typeof x !== "string"))) throw new ErrorDatos();
      validarToken(token);
      this.fallaComun();
      // D-8: todos los recibidos con ese nombre y periodo, sin los excluidos: 0 → null, 1 → ese, ≥ 2 → ambiguo.
      const excluidos = new Set(ex ?? []);
      const coincidencias = new Set<string>();
      for (const r of this.recibidos) {
        if (r.operacion === "reemplazar" && r.periodo === s.periodo && r.nombreArchivo === s.nomArchivoImportacion && r.numTicket !== null) {
          if (!excluidos.has(r.numTicket)) coincidencias.add(r.numTicket);
        }
      }
      if (coincidencias.size > 1) throw new ErrorPortalSire("respuesta_inesperada");
      const [numTicket] = coincidencias;
      return numTicket === undefined ? null : { numTicket };
    });
  }

  descargarReporte(
    token: TokenSire,
    s: { periodo: string; numTicket: string; reporte: ArchivoReporteSire },
  ): Promise<Uint8Array> {
    return this.ejecutar(() => {
      this.contar(undefined);
      validarPeriodo(s?.periodo);
      if (typeof s.numTicket !== "string" || !TICKET.test(s.numTicket) || !nombrePlano(s.reporte?.nombre)) throw new ErrorDatos();
      validarToken(token);
      this.fallaComun();
      if (!this.guiones.has(s.numTicket)) throw new ErrorDatos();
      const txt = new TextEncoder().encode("1|1044|Error de prueba del mock\n");
      return zipSync({ [`${s.reporte.nombre.replace(/\.zip$/i, "")}.txt`]: txt });
    });
  }

  // ── Apoyo ────────────────────────────────────────────────────────────────────────────────────────────────

  /** Convierte lo que lanza `fn` en una promesa rechazada (el puerto es asíncrono). */
  private ejecutar<T>(fn: () => T): Promise<T> {
    try {
      return Promise.resolve(fn());
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new ErrorDatos());
    }
  }

  private contar(ruc: unknown): void {
    this.totalLlamadas += 1;
    if (typeof ruc === "string") this.porRuc.set(ruc, (this.porRuc.get(ruc) ?? 0) + 1);
  }

  private prepararOperacion(token: TokenSire, s: SolicitudOperacionSire): void {
    this.contar(s?.ruc);
    validarOperacion(s);
    validarToken(token);
    this.fallaComun();
    centinela(s.ruc);
  }

  /** Modo «incierto*» activo (y gasta una vez), o `null`. */
  private fallaIncierta(): "incierto" | "incierto_recibido" | null {
    const m = this.modo;
    if (m !== "incierto" && m !== "incierto_recibido") return null;
    this.gastarVez();
    return m;
  }

  /** Modos comunes: afectan a todas las operaciones. */
  private fallaComun(): void {
    const m = this.modo;
    if (m === null || m === "incierto" || m === "incierto_recibido") return;
    this.gastarVez();
    if (m === "401") throw new ErrorCredencial();
    if (m === "timeout") throw new ErrorTransitorioSire("timeout");
    if (m === "5xx") throw new ErrorTransitorioSire("servidor");
    throw new ErrorDatos();
  }

  private gastarVez(): void {
    if (this.vecesRestantes === null) return;
    this.vecesRestantes -= 1;
    if (this.vecesRestantes <= 0) {
      this.modo = null;
      this.vecesRestantes = null;
    }
  }

  /** Ticket determinista por orden de creación; toma el guion pendiente o el avance por defecto. */
  private nuevoTicket(): string {
    this.contadorTickets += 1;
    const numTicket = `MOCK${String(this.contadorTickets).padStart(8, "0")}`;
    const estados = this.proximoGuion ?? AVANCE_POR_DEFECTO;
    this.proximoGuion = null;
    this.guiones.set(numTicket, { estados, consumidos: 0 });
    return numTicket;
  }
}

function validarToken(token: TokenSire): void {
  if (typeof token?.token !== "string" || token.token.trim() === "") throw new ErrorCredencial();
}

function validarPeriodo(periodo: unknown): void {
  if (typeof periodo !== "string" || !PERIODO.test(periodo)) throw new ErrorDatos();
}

function validarOperacion(s: SolicitudOperacionSire): void {
  if (typeof s !== "object" || s === null || typeof s.ruc !== "string" || !RUC.test(s.ruc)) throw new ErrorDatos();
  if (s.libro !== "compras" && s.libro !== "ventas") throw new ErrorDatos();
  validarPeriodo(s.periodo);
}

function nombrePlano(nombre: unknown): nombre is string {
  return typeof nombre === "string" && NOMBRE_PLANO.test(nombre) && !nombre.includes("..");
}

/** Nombre oficial de la 043 coherente con RUC, periodo y libro: `LE{ruc}{periodo}00{libro}021{0|1}12.zip`. */
function nombreCoherente(s: SolicitudReemplazo): boolean {
  const base = `LE${s.ruc}${s.periodo}00${LIBRO_EN_NOMBRE[s.libro]}021`;
  return s.nombreArchivo === `${base}012.zip` || s.nombreArchivo === `${base}112.zip`;
}

/** Centinela 6 (solo la creación TUS): el 422 de SUNAT con su lista de errores (CA-7); el archivo no se recibe. */
function rechazoPorRuc(ruc: string): void {
  if (ruc[ruc.length - 1] !== "6") return;
  throw new ErrorEnvioRechazado([
    { cod: "1024", mensaje: "El archivo fue previamente enviado" },
    { cod: "1044", mensaje: "El nombre del archivo no corresponde al periodo" },
  ]);
}

/** Centinelas como 009: RUC terminado en 7 / 8 / 9. */
function centinela(ruc: string): void {
  const d = ruc[ruc.length - 1];
  if (d === "7") throw new ErrorTransitorio();
  if (d === "8") throw new ErrorDatos();
  if (d === "9") throw new ErrorCredencial();
}
