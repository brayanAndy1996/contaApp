import { ErrorCredencial, ErrorDatos } from "../errores.js";
import type { ComprobanteEmitidoSol, CredencialSol, FilaVentaSire, SolEmitidos } from "../puertos.js";
import { dirFixturesSolEmitidosPorDefecto, leerFixtureSolEmitidos } from "./ruta-fixture.js";
import { MockSireApiClient } from "./sire-api-client.mock.js";

/**
 * Adaptador en memoria de `SolEmitidos` (spec 035, D-2; `SOL_PORTAL=mock`): los comprobantes emitidos que lista SOL de un
 * RUC y un periodo (por fecha de emisión).
 *
 * Origen, en este orden: `inyectar(...)` -> `{dirFixtures}/{ruc}/{periodo}.json` (forma `{filas: [...]}`; una lista vacía es
 * «no emitió nada») -> GENERADO determinista (sin reloj ni azar): las ventas de `MockSireApiClient` de ese RUC y periodo más
 * lo que el SIRE no trae (la boleta B001-291, una nota 07 en negativo, una factura USD con TC 3.752, un anulado, un número
 * con ceros a la izquierda) con comprobantes de ambas `fuente`.
 *
 * Errores de 023 D-1: la clave `clave-errada` da `ErrorCredencial`; RUC o periodo mal formados, y fixtures o filas
 * inyectadas defectuosas, dan `ErrorDatos`. Los mensajes son fijos: nunca incluyen RUC, usuario, clave ni ruta.
 * Devuelve copias y no conserva la credencial.
 */

const RE_RUC = /^[0-9]{11}$/;
const RE_PERIODO = /^([0-9]{4})(0[1-9]|1[0-2])$/;
const RE_TIPO = /^[0-9]{2}$/;
const RE_SERIE = /^[A-Za-z0-9]{4}$/;
const RE_NUMERO = /^[0-9]{1,8}$/;
const RE_FECHA = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const RE_MONTO = /^-?[0-9]{1,12}\.[0-9]{2}$/;
const RE_TIPO_CAMBIO = /^[0-9]{1,4}\.[0-9]{3}$/;

/** RUC sin fixture ni centinela, para pedirle al SIRE mock el conjunto genérico cuando el RUC pedido es un centinela (7, 8, 9). */
const RUC_NEUTRO = "20100000001";
const CLAVE_ERRADA = "clave-errada";
const CAMPOS_MONTO = ["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros"] as const;

export interface OpcionesMockSolEmitidos {
  /** Carpeta que contiene `{ruc}/{periodo}.json`. Por defecto `fixtures/sol/emitidos` del repositorio. */
  dirFixtures?: string;
}

export type InyeccionSolEmitidos =
  | { ruc: string; periodo: string; filas: ComprobanteEmitidoSol[] }
  | { ruc: string; periodo: string; error: Error };

type Inyectado = { filas: ComprobanteEmitidoSol[] } | { error: Error };

function esCadena(v: unknown): v is string {
  return typeof v === "string";
}

function fechaReal(v: string): boolean {
  const m = RE_FECHA.exec(v);
  if (m === null) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function montoOpcional(v: unknown): string | null {
  if (v === null) return null;
  if (!esCadena(v) || !RE_MONTO.test(v)) throw new ErrorDatos();
  return v;
}

/** Valida una fila y devuelve una copia con solo los campos del puerto. `ErrorDatos` (mensaje fijo) si algo no cumple. */
function validarFila(x: unknown): ComprobanteEmitidoSol {
  if (typeof x !== "object" || x === null || Array.isArray(x)) throw new ErrorDatos();
  const f = x as Record<string, unknown>;
  const { tipo, serie, numero, fechaEmision, docReceptor, total, moneda, estado, fuente } = f;
  const tipoDoc = f.tipoDocReceptor;
  const nombre = f.nombreReceptor;
  const tc = f.tipoCambio;
  if (
    !esCadena(tipo) || !RE_TIPO.test(tipo) ||
    !esCadena(serie) || !RE_SERIE.test(serie) ||
    !esCadena(numero) || !RE_NUMERO.test(numero) ||
    !esCadena(fechaEmision) || !fechaReal(fechaEmision) ||
    !esCadena(docReceptor) ||
    !(tipoDoc === null || esCadena(tipoDoc)) ||
    !(nombre === null || esCadena(nombre)) ||
    (moneda !== "PEN" && moneda !== "USD") ||
    !(tc === null || (esCadena(tc) && RE_TIPO_CAMBIO.test(tc))) ||
    !esCadena(total) || !RE_MONTO.test(total) ||
    (estado !== "vigente" && estado !== "anulado") ||
    (fuente !== "portal" && fuente !== "sistema_propio")
  ) {
    throw new ErrorDatos();
  }
  const montos = {} as Record<(typeof CAMPOS_MONTO)[number], string | null>;
  for (const c of CAMPOS_MONTO) montos[c] = montoOpcional(f[c]);
  return {
    tipo,
    serie,
    numero,
    fechaEmision,
    tipoDocReceptor: tipoDoc,
    docReceptor,
    nombreReceptor: nombre,
    moneda,
    tipoCambio: tc,
    ...montos,
    total,
    estado,
    fuente,
  };
}

function validarFilas(x: unknown): ComprobanteEmitidoSol[] {
  if (!Array.isArray(x)) throw new ErrorDatos();
  return x.map(validarFila);
}

function validarRucPeriodo(ruc: unknown, periodo: unknown): RegExpExecArray {
  const m = esCadena(periodo) ? RE_PERIODO.exec(periodo) : null;
  if (!esCadena(ruc) || !RE_RUC.test(ruc) || m === null) throw new ErrorDatos();
  return m;
}

function clave(f: { tipo: string; serie: string; numero: string }): string {
  return `${f.tipo}|${f.serie.toUpperCase()}|${f.numero.replace(/^0+(?=.)/, "")}`;
}

function ultimoDia(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

function copia(f: ComprobanteEmitidoSol): ComprobanteEmitidoSol {
  return { ...f };
}

function deVentaSire(v: FilaVentaSire): ComprobanteEmitidoSol {
  const conDocumento = v.tipoDocContraparte !== undefined;
  return {
    tipo: v.tipo,
    serie: v.serie,
    numero: v.numero,
    fechaEmision: v.fechaEmision,
    tipoDocReceptor: v.tipoDocContraparte ?? null,
    docReceptor: v.docContraparte,
    nombreReceptor: conDocumento ? `PRUEBA CLIENTE ${v.docContraparte}` : null,
    moneda: v.moneda,
    tipoCambio: v.tipoCambio ?? null,
    baseGravada: v.baseGravada,
    igv: v.igv,
    exonerada: v.exonerada,
    inafecta: v.inafecta,
    isc: v.isc,
    icbper: v.icbper,
    otros: v.otros,
    total: v.total,
    estado: "vigente",
    fuente: "portal",
  };
}

const SIN_COMPONENTES = { exonerada: null, inafecta: null, isc: null, icbper: null, otros: null } as const;

/** Lo que SOL muestra y el SIRE no trae, con fechas del mes pedido. Determinista. */
function extras(anio: string, mes: string): ComprobanteEmitidoSol[] {
  const f = (dia: number) => `${anio}-${mes}-${String(Math.min(dia, ultimoDia(Number(anio), Number(mes)))).padStart(2, "0")}`;
  return [
    { tipo: "03", serie: "B001", numero: "290", fechaEmision: f(3), tipoDocReceptor: null, docReceptor: "-", nombreReceptor: null, moneda: "PEN", tipoCambio: null, baseGravada: "100.00", igv: "18.00", ...SIN_COMPONENTES, total: "118.00", estado: "vigente", fuente: "portal" },
    // La boleta que el SIRE no trae (CA-1), y la misma con ceros a la izquierda (CA-3).
    { tipo: "03", serie: "B001", numero: "291", fechaEmision: f(4), tipoDocReceptor: null, docReceptor: "-", nombreReceptor: null, moneda: "PEN", tipoCambio: null, baseGravada: "100.00", igv: "18.00", ...SIN_COMPONENTES, total: "118.00", estado: "vigente", fuente: "sistema_propio" },
    { tipo: "03", serie: "B001", numero: "00000291", fechaEmision: f(4), tipoDocReceptor: null, docReceptor: "-", nombreReceptor: null, moneda: "PEN", tipoCambio: null, baseGravada: "100.00", igv: "18.00", ...SIN_COMPONENTES, total: "118.00", estado: "vigente", fuente: "portal" },
    { tipo: "03", serie: "B001", numero: "292", fechaEmision: f(6), tipoDocReceptor: null, docReceptor: "-", nombreReceptor: null, moneda: "PEN", tipoCambio: null, baseGravada: "50.00", igv: "9.00", ...SIN_COMPONENTES, total: "59.00", estado: "vigente", fuente: "portal" },
    // Nota de crédito en negativo (CA-2).
    { tipo: "07", serie: "F001", numero: "5", fechaEmision: f(8), tipoDocReceptor: "6", docReceptor: "20700000011", nombreReceptor: "PRUEBA PROVEEDOR ISC S.A.C.", moneda: "PEN", tipoCambio: null, baseGravada: "-50.00", igv: "-9.00", ...SIN_COMPONENTES, total: "-59.00", estado: "vigente", fuente: "portal" },
    // Factura en dólares con tipo de cambio de 3 decimales (CA-5).
    { tipo: "01", serie: "F002", numero: "3", fechaEmision: f(10), tipoDocReceptor: "6", docReceptor: "20700000045", nombreReceptor: "PRUEBA PROVEEDOR MIXTO S.A.C.", moneda: "USD", tipoCambio: "3.752", baseGravada: "100.00", igv: "18.00", ...SIN_COMPONENTES, total: "118.00", estado: "vigente", fuente: "sistema_propio" },
    // Anulado.
    { tipo: "01", serie: "F001", numero: "20", fechaEmision: f(12), tipoDocReceptor: "6", docReceptor: "20700000053", nombreReceptor: "PRUEBA PROVEEDOR BOLSAS S.A.C.", moneda: "PEN", tipoCambio: null, baseGravada: "200.00", igv: "36.00", ...SIN_COMPONENTES, total: "236.00", estado: "anulado", fuente: "portal" },
  ];
}

export class MockSolEmitidos implements SolEmitidos {
  private readonly dir: string;
  private readonly inyectados = new Map<string, Inyectado>();

  constructor(opciones: OpcionesMockSolEmitidos = {}) {
    this.dir = opciones.dirFixtures ?? dirFixturesSolEmitidosPorDefecto();
  }

  /** Fija lo que devolverá (o el error con que fallará) un RUC y periodo; manda sobre el fixture y el generado. */
  inyectar(i: InyeccionSolEmitidos): void {
    validarRucPeriodo(i.ruc, i.periodo);
    const llave = `${i.ruc}|${i.periodo}`;
    if ("error" in i) {
      this.inyectados.set(llave, { error: i.error });
      return;
    }
    this.inyectados.set(llave, { filas: validarFilas(i.filas) });
  }

  async listarComprobantesEmitidos(credencial: CredencialSol, opciones: { periodo: string }): Promise<ComprobanteEmitidoSol[]> {
    const ruc = credencial?.ruc;
    const periodo = opciones?.periodo;
    const m = validarRucPeriodo(ruc, periodo);
    if (credencial.claveSol === CLAVE_ERRADA) throw new ErrorCredencial();

    const inyectado = this.inyectados.get(`${ruc}|${periodo}`);
    if (inyectado !== undefined) {
      if ("error" in inyectado) throw inyectado.error;
      return inyectado.filas.map(copia);
    }

    const texto = await leerFixtureSolEmitidos(this.dir, ruc, periodo);
    if (texto !== null) {
      let datos: unknown;
      try {
        datos = JSON.parse(texto);
      } catch {
        throw new ErrorDatos();
      }
      return validarFilas((datos as { filas?: unknown } | null)?.filas);
    }

    return this.generar(ruc, periodo, m[1] ?? "", m[2] ?? "");
  }

  private async generar(ruc: string, periodo: string, anio: string, mes: string): Promise<ComprobanteEmitidoSol[]> {
    // Los centinelas del SIRE mock (RUC terminado en 7, 8 o 9) no aplican a SOL: se pide el conjunto genérico.
    const rucSire = /[789]$/.test(ruc) ? RUC_NEUTRO : ruc;
    const propuesta = await new MockSireApiClient().descargarPropuesta(
      { token: "mock-solemitidos", expiraEn: new Date(0) },
      { ruc: rucSire, periodo, libro: "ventas" },
    );
    if (propuesta.libro !== "ventas") throw new ErrorDatos();
    const filas = propuesta.filas.map(deVentaSire);
    const presentes = new Set(filas.map(clave));
    // Lo que el SIRE ya trae no se repite; `291` y su forma con ceros comparten clave a propósito (CA-3), por eso `presentes` es fijo.
    for (const e of extras(anio, mes)) if (!presentes.has(clave(e))) filas.push(e);
    return filas.map(copia);
  }
}
