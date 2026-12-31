// Prevalidación de una fila de ventas (spec 012b, D1, D12, P-6, P-8; plan, Contratos: Dominio). Es la
// única verdad de «esta venta tiene error»: la usa `prevalidar` por dentro y el servidor, con
// `erroresDeFilaVenta`, para decidir si una venta del SIRE es excluible. Sin las reglas de 011: el IGV se
// mira sobre `baseGravada` y, aparte, el del descuento sobre el suyo, salvo en una nota de crédito de un periodo anterior, donde se mira la
// suma (`ventas/igv.ts`; tasas vigentes, el criterio de compras; 053; 060, R-4 y P-6), y el cuadre es exacto (cuadraVenta).
// El IVAP no es IGV: solo avisa (`archivos/preparar.ts`).
import { Money, tasasIgvDe } from "../dinero/index";
import type { Cuadrable, Moneda } from "../dinero/index";
import { igvAceptableSuma, toleranciaIgv } from "../dinero/tasas-igv";
import { seleccionarFormato } from "../formatos/registro";
import type { RegistroFormatos } from "../formatos/registro";
import type { CabeceraTxt, FormatoTxt } from "../formatos/tipos";
import { COLUMNAS_VENTA, COMPONENTES_VENTA } from "../ventas/columnas";
import { esNotaAnterior, paresIgv } from "../ventas/igv";
import { monedaDeMontosVenta } from "../ventas/moneda-montos";
import type { MontosVentaGuardados } from "../ventas/moneda-montos";
import { erroresCuadre, erroresTipoCambio, tasasDeFila } from "./aritmetica";
import { compararErrores, invalida, leerCabecera, leerFilasVenta } from "./entrada";
import type { FilaVentaCopia } from "./entrada";
import { crearError } from "./errores";
import { validarEstructura } from "./estructura";
import { MONTOS_VENTA_POR_CONFIRMAR, igvNoCuadra } from "./explicaciones";
import type { ErrorPrevalidacion, FilaReemplazoVenta } from "./tipos";

/** Las doce columnas que componen el total, en la moneda en que están los montos. */
function cuadrable(f: FilaVentaCopia): Cuadrable {
  const componentes: readonly Money[] = Object.freeze(COMPONENTES_VENTA.map((c) => f.montos[c]));
  return { moneda: f.montos.total.moneda, total: f.montos.total, componentes: () => componentes };
}

/** Lo que hace falta de una venta leída para mirar su IGV. */
export interface VentaConIgv extends MontosVentaGuardados {
  readonly tipo: string;
  /** Emisión AAAA-MM-DD. */
  readonly fecha: string;
  readonly baseGravada: string;
  readonly igv: string;
  readonly descuentoBase: string;
  readonly descuentoIgv: string;
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string } };
}

/** Un monto de la venta leída; ausente es 0.00 (un descuento solo no cuadra: le falta el otro). */
const montoLeido = (x: string | undefined, moneda: Moneda): Money => Money.desde(x ?? "0.00", moneda);

/**
 * 059b (R-8) y 060 (R-4, P-6): la misma decisión que los errores `IGV` de `prevalidar`, sobre una venta leída, con la tolerancia de su
 * documento (072, R-5).
 * `periodo` (AAAAMM) es el del libro y todo código de producción lo pasa: sin él, una nota de un periodo anterior se mira por partes.
 */
export function igvVentaCuadra(v: VentaConIgv, periodo?: string): boolean {
  const modificado = v.datosOficiales?.modificado?.fecha;
  const tasas = tasasIgvDe({ tipo: v.tipo, emision: v.fecha, modificado });
  const moneda = monedaDeMontosVenta(v);
  const tolerancia = toleranciaIgv(moneda, v);
  const montos = {
    baseGravada: montoLeido(v.baseGravada, moneda),
    igv: montoLeido(v.igv, moneda),
    descuentoBase: montoLeido(v.descuentoBase, moneda),
    descuentoIgv: montoLeido(v.descuentoIgv, moneda),
  };
  return paresIgv(montos, esNotaAnterior(v.tipo, modificado, periodo)).every((p) => igvAceptableSuma(p.base, p.igv, tasas, tolerancia));
}

/** Un error `IGV` por cada base cuyo IGV no es 0.00 ni, con su mismo signo, el de una tasa vigente en su fecha (±0.01; en USD, 072 R-5). */
function igvVenta(f: FilaVentaCopia, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  const tasas = tasasDeFila(f);
  const tolerancia = toleranciaIgv(f.montos.total.moneda, f);
  const notaAnterior = esNotaAnterior(f.comprobante.tipo, f.datosOficiales.modificado.fecha, cabecera.periodo);
  return paresIgv(f.montos, notaAnterior)
    .filter((p) => !igvAceptableSuma(p.base, p.igv, tasas, tolerancia))
    .map((p) => crearError({ filaId: f.id, codigo: "IGV", campo: p.campo, explicacion: igvNoCuadra(p.igv, p.base, tasas) }));
}

/**
 * 072 (R-8): una agregada con los montos en dólares no se genera hasta confirmarlos; en 0.00 no hay nada que confirmar. En ventas no hace
 * falta `MONTOS_EN_DOLARES`: la otra fila que `ventaAFila` deja en dólares es la del SIRE sin TC, que ya da `USD_SIN_TC`.
 */
function porConfirmar(f: FilaVentaCopia): ErrorPrevalidacion[] {
  if (f.estado !== "agregada" || f.montos.total.moneda !== "USD" || COLUMNAS_VENTA.every((c) => f.montos[c].esCero())) return [];
  return [crearError({ filaId: f.id, codigo: "MONTOS_POR_CONFIRMAR", campo: null, explicacion: MONTOS_VENTA_POR_CONFIRMAR })];
}

/**
 * Errores de la propia fila: estructura y fecha contra el formato, tipo de cambio, montos por confirmar, cuadre e IGV. Sin
 * DUPLICADO ni SIN_FILAS (miran otras filas) ni los de la cabecera. Sin ordenar.
 */
export function erroresDeVentaCopia(f: FilaVentaCopia, formato: FormatoTxt, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  return [
    ...validarEstructura(f, formato, cabecera),
    ...erroresTipoCambio(f.id, f.moneda, f.tipoCambio),
    ...porConfirmar(f),
    ...erroresCuadre(f.id, cuadrable(f)),
    ...igvVenta(f, cabecera),
  ];
}

/**
 * Errores de prevalidación de la propia fila (sin DUPLICADO, SIN_FILAS ni los de la cabecera), en el
 * orden de `prevalidar`. Plan 012b, Contratos: Dominio. Una fila válida da []; la cabecera debe ser de
 * ventas y la fila, de ventas (si no, EntradaPrevalidacionInvalidaError). No mira el `estado`. `registro`
 * (043): por defecto REGISTRO_FORMATOS.
 */
export function erroresDeFilaVenta(
  cabecera: CabeceraTxt,
  fila: FilaReemplazoVenta,
  registro?: RegistroFormatos,
): ErrorPrevalidacion[] {
  const cab = leerCabecera(cabecera);
  if (cab.libro !== "ventas") invalida();
  const [copia] = leerFilasVenta([fila]) as [FilaVentaCopia];
  const formato = seleccionarFormato(cab.libro, cab.periodo, registro);
  return erroresDeVentaCopia(copia, formato, cab).sort(compararErrores);
}
