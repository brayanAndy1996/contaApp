// Generador sintético para el PVSIRE (spec 043, T9; CA-10, R-6, R-7). Escribe, fuera del repo, un ZIP por libro con
// los casos de CA-1 (ventas: también exportación, IVAP y descuentos, 060 CA-9) y una fila agregada de compras (CAR por la Tabla 7), con los formatos oficiales de 043. Solo es
// para uso local del contador de pruebas (T10): ningún CI ni el `test` del paquete lo ejecutan, salvo su prueba
// unitaria contra una carpeta temporal. Nada se envía a SUNAT. No hay ningún RUC escrito en este archivo: el del
// declarante llega por argumento y los de proveedores y clientes se calculan (dígito verificador módulo 11).
// Vive en `src/pvsire/` y no en `src/formatos/` porque es una herramienta de desarrollo, no producción (los umbrales
// de cobertura de 012 miden `src/formatos/`).
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  MontosComprobante,
  Money,
  RegistroFormatos,
  armarCar,
  emisorCar,
  generarTxt,
  seleccionarFormato,
} from "@contapp/domain";
import type {
  CabeceraTxt,
  ColumnaCompra,
  ColumnaVenta,
  DatosOficiales,
  DocumentoModificado,
  FilaReemplazo,
  FilaReemplazoVenta,
  FormatoTxt,
  Moneda,
} from "@contapp/domain";
import { validarRuc } from "@contapp/shared";
import { empaquetar } from "../formatos/index.js";

/** Todo rechazo de la entrada. El mensaje nunca incluye el RUC ni la ruta recibidos. */
export class SinteticoInvalidoError extends Error {
  readonly codigo: "RUC_INVALIDO" | "PERIODO_INVALIDO" | "SALIDA_EN_REPO" | "ARGUMENTOS";
  constructor(codigo: SinteticoInvalidoError["codigo"], mensaje: string) {
    super(mensaje);
    this.name = "SinteticoInvalidoError";
    this.codigo = codigo;
  }
}

export interface OpcionesSintetico {
  /** RUC de prueba del declarante (dígito verificador válido). */
  readonly ruc: string;
  /** AAAAMM, desde 202301 (vigencia de los formatos oficiales, D-1). */
  readonly periodo: string;
  /** Carpeta de salida. Por defecto `~/contapp-pvsire`. Nunca dentro del repo. */
  readonly salida?: string;
  /** Raíces de repositorio que la salida no puede tocar. Por defecto, las de la carpeta actual y la del script. */
  readonly raicesRepo?: readonly string[];
}

export interface ZipSintetico {
  readonly libro: "compras" | "ventas";
  /** Subcarpeta de `salida` donde quedó el ZIP. */
  readonly carpeta: "rce-car-vacio" | "rce-car-propuesta" | "rvie";
  readonly nombreZip: string;
  readonly ruta: string;
  readonly sha256: string;
  readonly lineas: number;
}

const PERIODO = /^[0-9]{4}(0[1-9]|1[0-2])$/;
const PERIODO_MINIMO = "202301";
const RAZON_DECLARANTE = "PRUEBA CONTRIBUYENTE SAC";
const PESOS_RUC = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

// ---------------------------------------------------------------- RUC sintéticos
/** RUC `20` + 8 dígitos de la secuencia + dígito verificador módulo 11. */
function rucSintetico(secuencia: number): string {
  const base = `20${String(secuencia).padStart(8, "0")}`;
  let suma = 0;
  for (let i = 0; i < PESOS_RUC.length; i++) suma += Number(base[i]) * (PESOS_RUC[i] as number);
  return base + String((11 - (suma % 11)) % 10);
}

/** `cantidad` RUC válidos y distintos entre sí y del declarante. */
function rucsDistintos(declarante: string, cantidad: number): string[] {
  const rucs: string[] = [];
  for (let n = 7_000_100; rucs.length < cantidad; n += 3) {
    const ruc = rucSintetico(n);
    if (ruc !== declarante) rucs.push(ruc);
  }
  return rucs;
}

// ---------------------------------------------------------------- fechas del periodo
interface Calendario {
  readonly anio: number;
  /** Fecha AAAA-MM-DD del día `dia` (1 a 28) del periodo. */
  readonly enPeriodo: (dia: number) => string;
  readonly enMesAnterior: (dia: number) => string;
  readonly enMesSiguiente: (dia: number) => string;
}

function calendario(periodo: string): Calendario {
  const anio = Number(periodo.slice(0, 4));
  const mes = Number(periodo.slice(4));
  const fecha = (a: number, m: number, d: number): string =>
    `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return {
    anio,
    enPeriodo: (d) => fecha(anio, mes, d),
    enMesAnterior: (d) => (mes === 1 ? fecha(anio - 1, 12, d) : fecha(anio, mes - 1, d)),
    enMesSiguiente: (d) => (mes === 12 ? fecha(anio + 1, 1, d) : fecha(anio, mes + 1, d)),
  };
}

// ---------------------------------------------------------------- compras (RCE)
type ColumnasCompra = Partial<Record<ColumnaCompra, string>>;
interface Contraparte {
  readonly tipo: string;
  readonly numero: string;
  readonly razonSocial: string;
}

interface CasoCompra {
  /** Descripción corta del caso (para el informe, nunca con datos). */
  readonly caso: string;
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly fecha: string;
  readonly prov: Contraparte;
  readonly cols: ColumnasCompra;
  readonly moneda?: Moneda;
  readonly tipoCambio?: string;
  readonly vence?: string;
  readonly damAnio?: string;
  readonly modificado?: DocumentoModificado;
  /** Fila agregada a mano: no trae CAR de la propuesta, lo arma la Tabla 7 (R-6). */
  readonly agregada?: boolean;
}

/** Los montos de compras van siempre en soles (072, R-1); `moneda` y el tipo de cambio son los del comprobante. */
function montosCompra(cols: ColumnasCompra): MontosComprobante {
  const valores = Object.values(cols).filter((v): v is string => v !== undefined);
  const total = Money.suma(valores.map((v) => Money.desde(v, "PEN")), "PEN");
  return MontosComprobante.desde("PEN", { ...cols, total: total.toString() });
}

function filaCompra(c: CasoCompra, rucDeclarante: string): FilaReemplazo {
  // La propuesta de SUNAT trae el CAR; aquí se simula con el de la Tabla 7. La fila agregada no lo trae.
  const car = c.agregada === true ? undefined : armarCar(emisorCar(c.tipo, c.prov.numero, rucDeclarante), c.tipo, c.serie, c.numero);
  const datos: DatosOficiales = {
    ...(car === undefined ? {} : { car }),
    ...(c.vence === undefined ? {} : { fechaVencimiento: c.vence }),
    ...(c.damAnio === undefined ? {} : { damAnio: c.damAnio }),
    ...(c.modificado === undefined ? {} : { modificado: c.modificado }),
  };
  return {
    id: `${c.tipo}-${c.serie}-${c.numero}`,
    estado: c.agregada === true ? "agregada" : "original",
    comprobante: { tipo: c.tipo, serie: c.serie, numero: c.numero },
    proveedor: c.prov,
    fechaEmision: c.fecha,
    moneda: c.moneda ?? "PEN",
    montos: montosCompra(c.cols),
    tipoCambio: c.tipoCambio ?? null,
    origenUsd: null,
    datosOficiales: datos,
  };
}

/** Casos del RCE: los de CA-1 aplicables a compras y la fila agregada (último). */
export function casosCompras(periodo: string, rucDeclarante: string): { caso: string; fila: FilaReemplazo }[] {
  const cal = calendario(periodo);
  const [r1, r2, r3, r4, r5, ra] = rucsDistintos(rucDeclarante, 6) as [string, string, string, string, string, string];
  const prov = (n: string, nombre: string): Contraparte => ({ tipo: "6", numero: n, razonSocial: nombre });
  const p1 = prov(r1, "PROVEEDOR UNO SAC");
  const p2 = prov(r2, "PROVEEDOR DOS SAC");
  const p3 = prov(r3, "PROVEEDOR TRES SAC");
  const p4 = prov(r4, "PROVEEDOR CUATRO SAC");
  const p5 = prov(r5, "PROVEEDOR CINCO SAC");
  const aduanas = prov(ra, "AGENTE ADUANAS UNO SAC");
  const modActual: DocumentoModificado = { fecha: cal.enPeriodo(1), tipo: "01", serie: "F001", numero: "9" };
  const modAnterior: DocumentoModificado = { fecha: cal.enMesAnterior(10), tipo: "01", serie: "F001", numero: "7" };
  const casos: readonly CasoCompra[] = [
    { caso: "factura 01 en PEN", tipo: "01", serie: "F001", numero: "123", fecha: cal.enPeriodo(5), prov: p1, cols: { biDg: "100.00", igvDg: "18.00" } },
    { caso: "DGNG (destino gravado y no gravado)", tipo: "01", serie: "F001", numero: "2056", fecha: cal.enPeriodo(6), prov: p2, cols: { biDg: "40.00", igvDg: "7.20", biDgng: "60.00", igvDgng: "10.80" } },
    { caso: "mixta 21.48 con IGV 1.61 (BI 8.97 + no gravado 12.51)", tipo: "01", serie: "F001", numero: "2057", fecha: cal.enPeriodo(7), prov: p2, cols: { biDg: "8.97", igvDg: "1.61", noGravado: "12.51" } },
    { caso: "ISC (770.00, sin BI ni IGV)", tipo: "01", serie: "F001", numero: "1040", fecha: cal.enPeriodo(2), prov: p1, cols: { isc: "770.00" } },
    { caso: "ICBPER", tipo: "01", serie: "F001", numero: "3064", fecha: cal.enPeriodo(8), prov: p3, cols: { biDg: "100.00", igvDg: "18.00", icbper: "1.50" } },
    { caso: "USD con tipo de cambio 3.300", tipo: "01", serie: "F001", numero: "4062", fecha: cal.enPeriodo(12), prov: p4, cols: { biDg: "0.50", igvDg: "0.10" }, moneda: "USD", tipoCambio: "3.3" },
    { caso: "nota de crédito 07 del periodo", tipo: "07", serie: "F001", numero: "55", fecha: cal.enPeriodo(14), prov: p1, cols: { biDg: "-100.00", igvDg: "-18.00" }, modificado: modActual },
    { caso: "nota de crédito 07 de un periodo anterior", tipo: "07", serie: "F001", numero: "56", fecha: cal.enPeriodo(15), prov: p1, cols: { biDg: "-30.00", igvDg: "-5.40" }, modificado: modAnterior },
    { caso: "nota de crédito 07 que modifica una DAM (código de aduana en el campo 31)", tipo: "07", serie: "FC01", numero: "7", fecha: cal.enPeriodo(16), prov: aduanas, cols: { biDg: "-1000.00", igvDg: "-180.00" }, modificado: { fecha: cal.enMesAnterior(20), tipo: "50", serie: "118", numero: "123456", dam: "118" } },
    { caso: "nota de débito 08", tipo: "08", serie: "F001", numero: "80", fecha: cal.enPeriodo(20), prov: p1, cols: { biDg: "20.00", igvDg: "3.60" }, modificado: modActual },
    { caso: "tipo 14 con fecha de vencimiento del mes siguiente", tipo: "14", serie: "0001", numero: "98765", fecha: cal.enPeriodo(10), prov: p3, cols: { biDg: "100.00", igvDg: "18.00" }, vence: cal.enMesSiguiente(5) },
    { caso: "DAM tipo 50 (aduana en la serie, año en el campo 9, fecha de pago en el periodo)", tipo: "50", serie: "118", numero: "123456", fecha: cal.enPeriodo(6), prov: aduanas, cols: { biDg: "1000.00", igvDg: "180.00" }, vence: cal.enPeriodo(6), damAnio: String(cal.anio) },
    { caso: "fila agregada a mano: CAR armado por la Tabla 7", tipo: "01", serie: "F009", numero: "9001", fecha: cal.enPeriodo(22), prov: p5, cols: { biDg: "50.00", igvDg: "9.00" }, agregada: true },
  ];
  return casos.map((c) => ({ caso: c.caso, fila: filaCompra(c, rucDeclarante) }));
}

// ---------------------------------------------------------------- ventas (RVIE)
interface CasoVenta {
  readonly caso: string;
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly fecha: string;
  /** Sin `tipo`: consumidor final (numero «-»). */
  readonly cliente: { readonly tipo?: string; readonly numero: string };
  readonly nombre?: string;
  readonly montos: Partial<Record<Exclude<ColumnaVenta, "total">, string>>;
  readonly moneda?: Moneda;
  readonly tipoCambio?: string;
  readonly vence?: string;
  readonly modificado?: DocumentoModificado;
}

function filaVenta(c: CasoVenta): FilaReemplazoVenta {
  // 072 (R-1): los montos van en soles; `moneda` y el tipo de cambio son los del documento.
  const v = (x: string | undefined): Money => Money.desde(x ?? "0.00", "PEN");
  const comp = {
    baseGravada: v(c.montos.baseGravada),
    descuentoBase: v(c.montos.descuentoBase),
    igv: v(c.montos.igv),
    descuentoIgv: v(c.montos.descuentoIgv),
    exportacion: v(c.montos.exportacion),
    exonerada: v(c.montos.exonerada),
    inafecta: v(c.montos.inafecta),
    isc: v(c.montos.isc),
    baseIvap: v(c.montos.baseIvap),
    ivap: v(c.montos.ivap),
    icbper: v(c.montos.icbper),
    otros: v(c.montos.otros),
  };
  const datos: DatosOficiales = {
    ...(c.nombre === undefined ? {} : { nombreContraparte: c.nombre }),
    ...(c.vence === undefined ? {} : { fechaVencimiento: c.vence }),
    ...(c.modificado === undefined ? {} : { modificado: c.modificado }),
  };
  return {
    id: `${c.tipo}-${c.serie}-${c.numero}`,
    estado: "original",
    comprobante: { tipo: c.tipo, serie: c.serie, numero: c.numero },
    contraparte: c.cliente,
    fechaEmision: c.fecha,
    montos: { ...comp, total: Money.suma(Object.values(comp), "PEN") },
    moneda: c.moneda ?? "PEN",
    tipoCambio: c.tipoCambio ?? null,
    datosOficiales: datos,
  };
}

/** Casos del RVIE: los de CA-1 aplicables a ventas (DAM y DGNG son solo de compras) y los de 060 (campos 14, 16, 18, 22 y 23). */
export function casosVentas(periodo: string, rucDeclarante: string): { caso: string; fila: FilaReemplazoVenta }[] {
  const cal = calendario(periodo);
  const [r1, r3] = rucsDistintos(rucDeclarante, 2) as [string, string];
  const c1 = { tipo: "6", numero: r1 } as const;
  const c3 = { tipo: "6", numero: r3 } as const;
  const consumidor = { numero: "-" } as const;
  const modActual: DocumentoModificado = { fecha: cal.enPeriodo(1), tipo: "01", serie: "F001", numero: "10" };
  const modAnterior: DocumentoModificado = { fecha: cal.enMesAnterior(10), tipo: "01", serie: "F001", numero: "7" };
  const casos: readonly CasoVenta[] = [
    { caso: "factura 01 al cliente con RUC y nombre", tipo: "01", serie: "F001", numero: "10", fecha: cal.enPeriodo(1), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "200.00", igv: "36.00" } },
    { caso: "boleta 03 al consumidor final (menos de 700.00)", tipo: "03", serie: "B001", numero: "290", fecha: cal.enPeriodo(3), cliente: consumidor, montos: { baseGravada: "100.00", igv: "18.00" } },
    { caso: "boleta de 700.00 con cliente (DNI y nombre)", tipo: "03", serie: "B001", numero: "291", fecha: cal.enPeriodo(4), cliente: { tipo: "1", numero: "11223344" }, nombre: "CLIENTE PERSONA UNO", montos: { baseGravada: "593.22", igv: "106.78" } },
    { caso: "nota de crédito 07 del periodo (campos 15 y 17)", tipo: "07", serie: "F001", numero: "1", fecha: cal.enPeriodo(12), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "-50.00", igv: "-9.00" }, modificado: modActual },
    { caso: "nota de crédito 07 de un periodo anterior (campos 16 y 18)", tipo: "07", serie: "F001", numero: "2", fecha: cal.enPeriodo(15), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "-30.00", igv: "-5.40" }, modificado: modAnterior },
    { caso: "nota de débito 08 de un periodo anterior (campos 15 y 17)", tipo: "08", serie: "F001", numero: "3", fecha: cal.enPeriodo(18), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "20.00", igv: "3.60" }, modificado: modAnterior },
    { caso: "tipo 14 con fecha de vencimiento del mes siguiente", tipo: "14", serie: "0001", numero: "4455", fecha: cal.enPeriodo(10), cliente: consumidor, montos: { baseGravada: "100.00", igv: "18.00" }, vence: cal.enMesSiguiente(5) },
    { caso: "USD con tipo de cambio 3.300", tipo: "01", serie: "F002", numero: "1", fecha: cal.enPeriodo(20), cliente: c3, nombre: "CLIENTE TRES SAC", montos: { baseGravada: "660.00", igv: "118.80" }, moneda: "USD", tipoCambio: "3.3" },
    { caso: "ISC, ICBPER, exonerada, inafecta y otros", tipo: "01", serie: "F001", numero: "20", fecha: cal.enPeriodo(21), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "100.00", igv: "18.00", exonerada: "5.00", inafecta: "3.00", isc: "10.00", icbper: "0.50", otros: "1.00" } },
    { caso: "exportación sin cliente (campo 14; 11 a 13 vacíos)", tipo: "01", serie: "F001", numero: "21", fecha: cal.enPeriodo(22), cliente: consumidor, montos: { exportacion: "2000.00" } },
    { caso: "IVAP (campos 22 y 23)", tipo: "01", serie: "F001", numero: "22", fecha: cal.enPeriodo(23), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseIvap: "500.00", ivap: "20.00" } },
    { caso: "factura con descuento (campos 15 a 18)", tipo: "01", serie: "F001", numero: "23", fecha: cal.enPeriodo(24), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { baseGravada: "1000.00", descuentoBase: "-100.00", igv: "180.00", descuentoIgv: "-18.00" } },
    { caso: "nota de crédito 07 de un periodo anterior con descuentos (campos 16 y 18)", tipo: "07", serie: "FC01", numero: "1", fecha: cal.enPeriodo(25), cliente: c1, nombre: "CLIENTE UNO SAC", montos: { descuentoBase: "-100.00", descuentoIgv: "-18.00" }, modificado: modAnterior },
  ];
  return casos.map((c) => ({ caso: c.caso, fila: filaVenta(c) }));
}

// ---------------------------------------------------------------- salida fuera del repo
/** Raíz del repositorio git que contiene `desde` (carpeta con `.git`), o `null`. */
export function raizDelRepo(desde: string): string | null {
  let actual = resolve(desde);
  for (;;) {
    if (existsSync(join(actual, ".git"))) return actual;
    const padre = dirname(actual);
    if (padre === actual) return null;
    actual = padre;
  }
}

/** Ruta real aunque no exista del todo: resuelve el ancestro más cercano que existe y le suma el resto. */
function rutaReal(ruta: string): string {
  const absoluta = resolve(ruta);
  const resto: string[] = [];
  let actual = absoluta;
  while (!existsSync(actual)) {
    const padre = dirname(actual);
    if (padre === actual) return absoluta;
    resto.unshift(basename(actual));
    actual = padre;
  }
  return join(realpathSync(actual), ...resto);
}

function raicesPorDefecto(): string[] {
  const candidatas = [process.cwd(), process.argv[1] === undefined ? null : dirname(resolve(process.argv[1]))];
  const raices: string[] = [];
  for (const c of candidatas) {
    const raiz = c === null ? null : raizDelRepo(c);
    if (raiz !== null) raices.push(rutaReal(raiz));
  }
  return raices;
}

function verificarSalida(salida: string, raices: readonly string[]): string {
  const real = rutaReal(salida);
  for (const raiz of raices) {
    const base = rutaReal(raiz);
    if (real === base || real.startsWith(base + sep)) {
      throw new SinteticoInvalidoError("SALIDA_EN_REPO", "La carpeta de salida no puede estar dentro del repositorio (R-7)");
    }
  }
  return real;
}

// ---------------------------------------------------------------- generación
/**
 * Genera los 3 ZIP (RCE con `car: "vacio"`, RCE con `car: "propuesta"` y RVIE) bajo `salida`, en las subcarpetas
 * `rce-car-vacio/`, `rce-car-propuesta/` y `rvie/` (el nombre oficial del RCE es el mismo en las dos variantes).
 * Lanza SinteticoInvalidoError si el RUC no es válido, el periodo no es AAAAMM desde 202301 o la salida cae dentro del repo.
 */
export function generarSintetico(opciones: OpcionesSintetico): ZipSintetico[] {
  const { ruc, periodo } = opciones;
  if (typeof ruc !== "string" || !validarRuc(ruc)) {
    throw new SinteticoInvalidoError("RUC_INVALIDO", "El RUC no es válido (11 dígitos con dígito verificador)");
  }
  if (typeof periodo !== "string" || !PERIODO.test(periodo) || periodo < PERIODO_MINIMO) {
    throw new SinteticoInvalidoError("PERIODO_INVALIDO", `El periodo debe ser AAAAMM desde ${PERIODO_MINIMO}`);
  }
  const salida = verificarSalida(opciones.salida ?? join(homedir(), "contapp-pvsire"), opciones.raicesRepo ?? raicesPorDefecto());

  const cabecera = (libro: "compras" | "ventas"): CabeceraTxt => ({
    rucDeclarante: ruc,
    razonSocialDeclarante: RAZON_DECLARANTE,
    periodo,
    libro,
  });
  // Los formatos oficiales de 043 (`oficial: true` desde T11): el RCE con un registro propio por variante del CAR (R-6).
  const rce: FormatoTxt = seleccionarFormato("compras", periodo);
  const registroRce = (car: "vacio" | "propuesta"): RegistroFormatos => RegistroFormatos.desde([{ ...rce, car }]);
  const filasCompra = casosCompras(periodo, ruc).map((c) => c.fila);
  const filasVenta = casosVentas(periodo, ruc).map((c) => c.fila);
  const ahora = new Date();

  const escribir = (
    libro: ZipSintetico["libro"],
    carpeta: ZipSintetico["carpeta"],
    resultado: ReturnType<typeof generarTxt>,
  ): ZipSintetico => {
    const paquete = empaquetar(resultado.bytes, { nombreTxt: resultado.nombreTxt, nombreZip: resultado.nombreZip }, ahora);
    const dir = join(salida, carpeta);
    mkdirSync(dir, { recursive: true });
    const ruta = join(dir, paquete.nombreZip);
    writeFileSync(ruta, paquete.zip);
    return { libro, carpeta, nombreZip: paquete.nombreZip, ruta, sha256: paquete.sha256Zip, lineas: resultado.lineas };
  };

  const compras = (car: "vacio" | "propuesta") =>
    generarTxt(filasCompra, cabecera("compras"), { registro: registroRce(car) });
  return [
    escribir("compras", "rce-car-vacio", compras("vacio")),
    escribir("compras", "rce-car-propuesta", compras("propuesta")),
    escribir("ventas", "rvie", generarTxt(filasVenta, cabecera("ventas"))),
  ];
}

// ---------------------------------------------------------------- argumentos
const USO = "Uso: pvsire:sintetico --ruc <RUC de prueba> --periodo AAAAMM [--salida <carpeta>]";

/** Lee `--ruc`, `--periodo` y `--salida` (cada uno con su valor). Lanza SinteticoInvalidoError si falta o sobra algo. */
export function leerArgumentos(argv: readonly string[]): OpcionesSintetico {
  const valores = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const clave = argv[i];
    const valor = argv[i + 1];
    if ((clave !== "--ruc" && clave !== "--periodo" && clave !== "--salida") || valor === undefined || valores.has(clave)) {
      throw new SinteticoInvalidoError("ARGUMENTOS", USO);
    }
    valores.set(clave, valor);
  }
  const ruc = valores.get("--ruc");
  const periodo = valores.get("--periodo");
  const salida = valores.get("--salida");
  if (ruc === undefined || periodo === undefined) throw new SinteticoInvalidoError("ARGUMENTOS", USO);
  return { ruc, periodo, ...(salida === undefined ? {} : { salida }) };
}
