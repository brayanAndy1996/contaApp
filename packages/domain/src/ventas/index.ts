// API pública de ventas/ (spec 013, plan, Contratos: Dominio). Las columnas y los helpers son internos.
export { resumirVentas } from "./resumen";
export type { FilaResumenVenta, ResumenVentas, TotalesPorTipo, TotalesVenta, VentaSinConvertir } from "./resumen";
export { LAYOUT_VENTAS_PROVISIONAL, cuadraVenta, validarFilaVenta } from "./layout";
export type { ColumnaLayout, ErrorFilaVenta, FilaVentaValida, LayoutVentas, ResultadoFilaVenta } from "./layout";
export type { ColumnaVenta, ColumnaVentaOpcional, MontosVenta } from "./columnas";
export { columnasEnUso } from "./en-uso";
export { notaEquivalente } from "./equivalencia";
export { monedaDeMontosVenta, ventaEnSoles, ventaPorConfirmar } from "./moneda-montos";
export type { MontosVentaGuardados } from "./moneda-montos";
export { corregirVenta } from "./corregir";
export type {
  AvisoCorreccionVenta,
  MontosCorregirVenta,
  RechazoCorreccionVenta,
  ResultadoCorreccionVenta,
  VentaCorregible,
} from "./corregir";
