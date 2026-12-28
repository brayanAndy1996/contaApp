// Prevalidación de una fila de ventas (spec 012b, D1, D12, P-6, P-8; plan, Contratos: Dominio). Es la
// única verdad de «esta venta tiene error»: la usa `prevalidar` por dentro y el servidor, con
// `erroresDeFilaVenta`, para decidir si una venta del SIRE es excluible. Sin las reglas de 011: el IGV se
// mira sobre `baseGravada` y, aparte, el del descuento sobre el suyo (tasas vigentes, igvAceptable como en compras; 053; 060, R-4), y el
// cuadre es exacto (cuadraVenta). El IVAP no es IGV: solo avisa (`archivos/preparar.ts`).
import { Money, TOLERANCIA_IGV, tasasIgvDe } from "../dinero/index";
import type { Cuadrable, VigenciaTasa } from "../dinero/index";
import { igvAceptable } from "../dinero/tasas-igv";
import { seleccionarFormato } from "../formatos/registro";
import type { RegistroFormatos } from "../formatos/registro";
import type { CabeceraTxt, FormatoTxt } from "../formatos/tipos";
import { COMPONENTES_VENTA } from "../ventas/columnas";
import { erroresCuadre, erroresTipoCambio, tasasDeFila } from "./aritmetica";
import { compararErrores, invalida, leerCabecera, leerFilasVenta } from "./entrada";
import type { FilaVentaCopia } from "./entrada";
import { crearError } from "./errores";
import { validarEstructura } from "./estructura";
import { igvNoCuadra } from "./explicaciones";
import type { ErrorPrevalidacion, FilaReemplazoVenta } from "./tipos";

/** Las doce columnas que componen el total, en la moneda de la venta. */
function cuadrable(f: FilaVentaCopia): Cuadrable {
  const componentes: readonly Money[] = Object.freeze(COMPONENTES_VENTA.map((c) => f.montos[c]));
  return { moneda: f.moneda, total: f.montos.total, componentes: () => componentes };
}

/** IGV sobre la base gravada: 0.00, o del mismo signo que la base y a una tasa vigente en su fecha (±0.01). */
const igvCuadraConBase = (baseGravada: Money, igv: Money, tasas: readonly VigenciaTasa[]): boolean =>
  igvAceptable(baseGravada, igv, tasas, TOLERANCIA_IGV);

/** Lo que hace falta de una venta leída para mirar su IGV. */
export interface VentaConIgv {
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
const montoLeido = (x: string | undefined): Money => Money.desde(x ?? "0.00", "PEN");

/** 059b (R-8) y 060 (R-4): la misma decisión que los errores `IGV` de `prevalidar`, sobre una venta leída. No depende de la moneda. */
export function igvVentaCuadra(v: VentaConIgv): boolean {
  const tasas = tasasIgvDe({ tipo: v.tipo, emision: v.fecha, modificado: v.datosOficiales?.modificado?.fecha });
  return (
    igvCuadraConBase(Money.desde(v.baseGravada, "PEN"), Money.desde(v.igv, "PEN"), tasas) &&
    igvCuadraConBase(montoLeido(v.descuentoBase), montoLeido(v.descuentoIgv), tasas)
  );
}

function igvVenta(f: FilaVentaCopia): ErrorPrevalidacion[] {
  const { baseGravada, igv, descuentoBase, descuentoIgv } = f.montos;
  const tasas = tasasDeFila(f);
  const errores: ErrorPrevalidacion[] = [];
  const mirar = (campo: "igv" | "descuentoIgv", base: Money, suIgv: Money): void => {
    if (igvCuadraConBase(base, suIgv, tasas)) return;
    errores.push(crearError({ filaId: f.id, codigo: "IGV", campo, explicacion: igvNoCuadra(suIgv, base, tasas) }));
  };
  mirar("igv", baseGravada, igv);
  mirar("descuentoIgv", descuentoBase, descuentoIgv);
  return errores;
}

/**
 * Errores de la propia fila: estructura y fecha contra el formato, tipo de cambio, cuadre e IGV. Sin
 * DUPLICADO ni SIN_FILAS (miran otras filas) ni los de la cabecera. Sin ordenar.
 */
export function erroresDeVentaCopia(f: FilaVentaCopia, formato: FormatoTxt, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  return [
    ...validarEstructura(f, formato, cabecera),
    ...erroresTipoCambio(f.id, f.moneda, f.tipoCambio),
    ...erroresCuadre(f.id, cuadrable(f)),
    ...igvVenta(f),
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
