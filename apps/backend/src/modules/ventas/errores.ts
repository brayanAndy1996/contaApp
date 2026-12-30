import { HttpException, HttpStatus } from "@nestjs/common";

/** Códigos de error propios de las rutas de ventas (spec 013). Los de acceso (404, 409 archivado, 400) son de `AccesoError`. */
export type CodigoVentas =
  | "duplicado"
  | "venta_descuadrada"
  | "venta_no_quitable"
  | "salto_fuera_de_faltante"
  | "resumen_fuera_de_rango"
  | "layout_no_oficial"
  | "propuesta_demasiado_grande"
  | "filas_con_errores"
  | "archivo_invalido"
  | "columnas_faltantes"
  | "archivo_ajeno"
  | "columna_sin_equivalente"
  | "rango_no_soportado"
  | "archivo_demasiado_grande"
  | "periodo_revisado"
  | "periodo_generado"
  | "estado_invalido"
  | "no_excluible"
  | "ya_excluida"
  | "no_excluida"
  | "venta_excluida"
  | "montos_sin_confirmar"
  | "montos_ya_confirmados"
  | "venta_sin_tipo_cambio"
  | "version_obsoleta"
  | "sin_cambios";

const ESTADO: Record<CodigoVentas, number> = {
  // D9: la clave (tipo, serie, número) ya está en el periodo, también contra una fila del SIRE.
  duplicado: HttpStatus.CONFLICT,
  // D9: el total no cuadra con Σ de las siete columnas (tolerancia 0.00).
  venta_descuadrada: HttpStatus.BAD_REQUEST,
  // D4: solo se quita lo agregado a mano; una fila del SIRE es inmutable.
  venta_no_quitable: HttpStatus.CONFLICT,
  // D8: el rango a justificar no está dentro de un faltante actual.
  salto_fuera_de_faltante: HttpStatus.BAD_REQUEST,
  // D11: una suma excede NUMERIC(14,2) (`MontoFueraDeRangoError` del dominio): error controlado, nunca un 500.
  resumen_fuera_de_rango: HttpStatus.UNPROCESSABLE_ENTITY,
  // D6: el layout de importación es provisional (`oficial: false`) y en producción no se usa.
  layout_no_oficial: HttpStatus.UNPROCESSABLE_ENTITY,
  // D10, P-9: más de 20.000 filas en el archivo o en el periodo tras complementar.
  propuesta_demasiado_grande: HttpStatus.UNPROCESSABLE_ENTITY,
  // D3, D6: confirmar es todo o nada; con una fila con error no se guarda nada.
  filas_con_errores: HttpStatus.UNPROCESSABLE_ENTITY,
  // El lector de archivos de 007b (los mismos códigos y estados que la importación de clientes).
  archivo_invalido: HttpStatus.BAD_REQUEST,
  columnas_faltantes: HttpStatus.BAD_REQUEST,
  // 044: el archivo real del SIRE trae otro RUC u otro periodo (en una sola fila basta); no es de este cliente y periodo.
  archivo_ajeno: HttpStatus.UNPROCESSABLE_ENTITY,
  // 044, P-7: una columna del SIRE sin equivalente en el puerto trae un monto distinto de cero; se rechaza el archivo entero.
  columna_sin_equivalente: HttpStatus.UNPROCESSABLE_ENTITY,
  // 060a, R-9: «Nro Final (Rango)» trae comprobantes agrupados; se rechaza el archivo entero.
  rango_no_soportado: HttpStatus.UNPROCESSABLE_ENTITY,
  archivo_demasiado_grande: HttpStatus.PAYLOAD_TOO_LARGE,
  // 012b D5, P-9: el periodo está revisado y quien escribe no tiene `sire.aprobar_generar`.
  periodo_revisado: HttpStatus.FORBIDDEN,
  // 012b D5: el periodo ya generó su archivo; nadie escribe hasta reabrirlo.
  periodo_generado: HttpStatus.CONFLICT,
  // 012b P-1: el estado esperado del periodo no es el vigente (revisar desde algo que no es `abierto`, reabrir un `abierto`).
  estado_invalido: HttpStatus.CONFLICT,
  // 012b D12, ampliada por 059a R-1: se excluye cualquier venta del SIRE; una agregada a mano no (se quita).
  no_excluible: HttpStatus.CONFLICT,
  ya_excluida: HttpStatus.CONFLICT,
  no_excluida: HttpStatus.CONFLICT,
  // 059b R-12: primero se restaura; alguien cambió la venta antes.
  venta_excluida: HttpStatus.CONFLICT,
  version_obsoleta: HttpStatus.CONFLICT,
  // 072 R-8, R-9: una por confirmar no se corrige; lo que no está por confirmar no se convierte ni se confirma otra vez; en dólares y sin
  // tipo de cambio no se corrige ni se convierte.
  montos_sin_confirmar: HttpStatus.CONFLICT,
  montos_ya_confirmados: HttpStatus.CONFLICT,
  venta_sin_tipo_cambio: HttpStatus.CONFLICT,
  // 059b: los mismos montos, 0.00 sobre 0.00 o volver al original sin nada que deshacer.
  sin_cambios: HttpStatus.BAD_REQUEST,
};

/**
 * Error de ventas: cuerpo `{ codigo }` sin eco de la entrada (ni filas ni montos ni ids) y el estado del contrato.
 * El filtro global lo responde tal cual.
 */
export class VentasError extends HttpException {
  readonly codigo: CodigoVentas;

  constructor(codigo: CodigoVentas) {
    super({ codigo }, ESTADO[codigo]);
    this.name = "VentasError";
    this.codigo = codigo;
  }
}
