import {
  estadoPeriodoRespuestaSchema,
  exclusionVentaSchema,
  type DatosOficialesVentaEdicion,
  type EstadoPeriodoRespuesta,
  type ExcluirVentaInput,
  type ReabrirPeriodo,
  type ResumenVentasVista,
  COLUMNAS_VENTA_OPCIONALES,
  type ColumnaVentaOpcional,
  type MontosVentaDto,
  type CorrelatividadVentasDto,
  type DiferenciaVentasDto,
  type PaginaVentasDto,
  type PropuestaVentasDto,
  type ResumenVentasDto,
  type SaltoJustificarInput,
  type TamanoPaginaVentas,
  type VentaAgregarInput,
  type VentaDto,
  type VistaPreviaVentas,
  type MonedaMontosVenta,
  type MotivoFilaVenta,
  type MotivoAdvertenciaVenta,
  type NotasDeVentaDto,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { api, type RespuestaApi } from "./api";
import { MENSAJES_COMPRAS } from "./compras";
import { descargarExcel, type ArchivoExcel } from "./exportar-excel";
import { MENSAJES_ARCHIVO_SIRE, mensajeDeArchivoSire } from "./importar-sire";
import { iguales } from "./montos-compras";

// Cliente HTTP y textos de la pantalla de ventas (spec 013, D14). Solo envía y recibe lo del contrato de
// `@contapp/shared`. Los montos son SIEMPRE cadenas del servidor: aquí no se convierten, suman ni comparan.

/**
 * `GET …/ventas/resumen` (013 + 012b): suma `estado`, `excluidas` y (017) `autor` y `en` de quien marcó el periodo. Son opcionales aquí para tolerar un
 * servidor anterior a 012b: sin `estado`, el periodo se trata como `abierto`.
 */
export type ResumenVentasConEstado = Omit<ResumenVentasDto, "columnasEnUso"> &
  Partial<Pick<ResumenVentasVista, "estado" | "excluidas" | "autor" | "en" | "columnasEnUso">>;

export type {
  CorrelatividadVentasDto,
  DiferenciaVentasDto,
  PaginaVentasDto,
  PropuestaVentasDto,
  ResumenVentasDto,
  VentaDto,
  VistaPreviaVentas,
};

export const MENSAJES_VENTAS = {
  titulo: "Ventas",
  tituloImportar: "Importar propuesta de ventas",
  etiquetaPeriodo: "Periodo (AAAAMM)",
  periodoInvalido: "Ingresa un periodo válido (AAAAMM).",
  descargar: "Descargar",
  reintentar: "Reintentar",
  importar: "Importar propuesta",
  enCola: (n: number) => `En cola · posición ${n}`,
  enColaSinPosicion: "En cola",
  ejecutando: "Descargando la propuesta…",
  descargaCancelada: "La descarga se canceló.",
  descargaFallida: "La descarga falló",
  resumenDescarga: (nuevos: number, difieren: number) =>
    `${nuevos} nuevos, ${difieren} difieren`,
  ultimaDescarga: (fecha: string) => `Última descarga: ${fecha}`,
  sinDescargas: "Aún no hay descargas de este periodo.",
  filasPorPagina: "Filas por página",
  siguiente: "Siguiente",
  anterior: "Anterior",
  filtrar: "Filtrar",
  filtrosInvalidos: "Revisa los filtros.",
  todasLimitada: (total: string) =>
    `Se muestran las primeras 5.000 filas de ${total}. Para ver el resto, usa la paginación.`,
  buscar: "Buscar",
  filtroTipo: "Tipo",
  filtroSerie: "Serie",
  montoMinimo: "Monto mínimo",
  montoMaximo: "Monto máximo",
  tablaVentas: "Ventas del periodo",
  sinVentas: "No hay ventas en este periodo.",
  importesEnSoles: "Importes en soles",
  avisoUsdSinTipoCambio:
    "Hay ventas en USD sin tipo de cambio: no se incluyen en el resumen.",
  /** Spec 072 (R-8): agregadas en dólares cuyos montos faltan confirmar; `n` es el `porConfirmar` del servidor. */
  avisoUsdPorConfirmar: (n: number) =>
    `${
      n === 1
        ? "1 venta en dólares tiene"
        : n > 1
          ? `${n} ventas en dólares tienen`
          : "Hay ventas en dólares que tienen"
    } los montos por confirmar. Mientras tanto, el resumen los convierte con el tipo de cambio y no podrás generar el archivo. ` +
    "Búscalas por la marca «Por confirmar» y elige en «Más» «Convertir a soles» o «Ya están en soles».",
  /** Spec 072: textos de las ventas en dólares; los rótulos son los mismos de compras. */
  montosSoles: {
    ...MENSAJES_COMPRAS.montosSoles,
    notaLista: "Los montos están en soles (S/), también en las ventas en dólares.",
    ayudaPorConfirmar:
      "Venta agregada con los montos en dólares. Conviértela a soles o indica que ya están en soles.",
    explicacionConvertir:
      "Los montos guardados están en dólares. Se convierten a soles con el tipo de cambio de la venta.",
    sePuedeDeshacer: "Puedes revertirlo con «Volver al original».",
    yaConfirmada: "Esta venta ya no está por confirmar: sus montos ya cuentan en soles.",
    sinTipoCambio: "La venta no tiene tipo de cambio: no se puede convertir.",
  },
  /** Spec 072 (R-6): la vista previa no sabe en qué moneda venía el archivo. */
  avisoImportacionEnSoles:
    "Los montos del archivo se toman en soles, también en las ventas en dólares (así los entrega el SIRE). Si tu archivo las trae en dólares, no lo importes.",
  faltaUno: (clave: string) => `Falta ${clave}`,
  faltaRango: (desde: string, hasta: string) => `Faltan ${desde} a ${hasta}`,
  numeracionCompleta: "Numeración completa",
  /** 059a (R-3): las excluidas de una serie; `claves` son las que manda el servidor y `total`, todas. */
  excluidasDeSerie: (total: number, claves: readonly string[]) =>
    `${total} ${total === 1 ? "excluida" : "excluidas"}: ${claves.join(", ")}${
      total > claves.length ? ` y ${total - claves.length} más` : ""
    }`,
  noEvaluable: "No evaluable",
  justificado: "Justificado",
  justificadoEnParte: "Justificado en parte",
  porRevisar: (n: number) => `Saltos por revisar: ${n}`,
  nombreSerie: (tipo: string, serie: string) => `Tipo ${tipo} · serie ${serie}`,
  justificar: "Justificar",
  formularioJustificar: "Justificar salto",
  comentarioRequerido: "Escribe un comentario de 1 a 500 caracteres.",
  guardar: "Guardar",
  cancelar: "Cancelar",
  etiquetaComentario: "Comentario",
  justificarInvalido:
    "No se pudo justificar: revisa el comentario y el rango del salto.",
  agregarVenta: "Agregar venta",
  agregarVentaManual: "Agregar venta manual",
  formularioAgregar: "Agregar venta",
  agregar: "Agregar",
  campos: {
    tipo: "Tipo",
    serie: "Serie",
    numero: "Número",
    fecha: "Fecha de emisión",
    moneda: "Moneda",
    tipoCambio: "Tipo de cambio",
    tipoDoc: "Tipo de documento",
    documento: "Documento",
    baseGravada: "Base gravada",
    igv: "IGV",
    exonerada: "Exonerada",
    inafecta: "Inafecta",
    isc: "ISC",
    icbper: "ICBPER",
    otros: "Otros",
    total: "Total",
    exportacion: "Exportación",
    descuentoBase: "Dscto. base",
    descuentoIgv: "Dscto. IGV",
    baseIvap: "Base IVAP",
    ivap: "IVAP",
  },
  grupoOpcionales: "Exportación, IVAP y descuentos",
  ventaAgregada: "Venta agregada.",
  datosInvalidos: "Revisa los datos de la venta.",
  tipoCambioObligatorio: "Ingresa el tipo de cambio: es obligatorio en una venta en USD.",
  ventaDuplicada:
    "Ya existe una venta con ese tipo, serie y número en el periodo.",
  tituloDiferencias: "Diferencias de la última descarga",
  sinDiferencias: "La última descarga no trajo diferencias.",
  clienteArchivado: "El cliente está archivado y es de solo lectura.",
  archivo: "Archivo (.xlsx, .csv o .txt)",
  revisarArchivo: "Revisar archivo",
  confirmarImportacion: "Confirmar importación",
  verVentas: "Ver ventas del periodo",
  validas: (n: number) => `Filas válidas: ${n}`,
  conError: (n: number) => `Filas con error: ${n}`,
  estadoFila: {
    valida: "Válida",
    conError: "Con error",
    // D22: válida pero con algo que revisar; no bloquea la importación.
    conAdvertencia: "Válida con advertencia",
  },
  conAdvertencia: (n: number) => `Filas con advertencia: ${n}`,
  avisoAdvertencias:
    "Las filas con advertencia se pueden confirmar: se guardan tal cual.",
  // Códigos cerrados de `MOTIVOS_ADVERTENCIA_VENTA` (shared); nunca el monto ni el contenido de la celda.
  advertencias: {
    descuadre:
      "El total no cuadra con la suma de los componentes; se guardará tal cual.",
    tipo_cambio_requerido:
      "Falta el tipo de cambio de la venta en USD; no se incluirá en el resumen.",
  } satisfies Record<MotivoAdvertenciaVenta, string>,
  // D26: marca de una venta del SIRE cuyo total no cuadra con la suma de los componentes (se muestra tal cual llegó).
  noCuadra: "No cuadra",
  // D23: revertir una justificación y quitar una venta agregada a mano (ambos piden confirmación).
  revertir: "Revertir",
  quitar: "Quitar",
  confirmar: "Confirmar",
  confirmarRevertir: (clave: string) =>
    `¿Revertir la justificación del salto ${clave}? Quedará registro de quién la revirtió y cuándo.`,
  confirmarQuitar: (clave: string) =>
    `¿Quitar la venta ${clave} agregada a mano? Esta acción no se puede deshacer.`,
  justificacionRevertida: "Justificación revertida.",
  ventaQuitada: "Venta quitada.",
  errorRevertir: "No se pudo revertir la justificación.",
  errorQuitar: "No se pudo quitar la venta.",
  corregirFilas:
    "Corrige las filas con error: si alguna falla no se guarda nada.",
  // Spec 044: errores del archivo real del SIRE (.txt o .zip).
  ...MENSAJES_ARCHIVO_SIRE,
  filasOcultas: (n: number) =>
    `Se omiten ${n} filas válidas de la lista; las filas con error se muestran todas.`,
  // Códigos cerrados de `MOTIVOS_FILA_VENTA` (shared); el texto nunca incluye el contenido de la celda.
  motivos: {
    campo_obligatorio: "Falta un dato obligatorio.",
    tipo_invalido: "El tipo de comprobante no es válido.",
    serie_invalida: "La serie no es válida.",
    numero_invalido: "El número no es válido.",
    fecha_invalida: "La fecha no es válida.",
    moneda_invalida: "La moneda no es válida.",
    tipo_cambio_invalido: "El tipo de cambio no es válido.",
    documento_invalido:
      "El número de documento de la contraparte no es válido: solo letras, dígitos o guiones, hasta 20 caracteres.",
    tipo_documento_invalido:
      "El tipo de documento de la contraparte no es válido: debe ser el código de SUNAT de un carácter (por ejemplo, 1 = DNI, 6 = RUC).",
    monto_invalido: "Un monto no es válido.",
    celda_peligrosa: "La fila contiene una fórmula o un carácter no permitido.",
  } satisfies Record<MotivoFilaVenta, string>,
  // Spec 012b: estado del periodo de ventas (P-1, P-9), excluir y restaurar (P-8, D12) y errores de escritura.
  soloLectura: {
    generado: "El periodo ya está generado: reábrelo para modificar las ventas.",
    enviado: "El periodo ya se envió a SUNAT: reábrelo para modificar las ventas.",
    revisadoSinAprobar:
      "El periodo está revisado: solo quien puede aprobar y generar modifica las ventas.",
  },
  estadoPeriodo: {
    abierto: "Abierto",
    revisado: "Revisado",
    generado: "Generado",
    enviado: "Enviado a SUNAT",
  },
  excluidas: (n: number) =>
    n === 1 ? "1 venta excluida del archivo." : `${n} ventas excluidas del archivo.`,
  excluir: "Excluir",
  excluirVenta: "Excluir venta",
  excluirComprobante: (clave: string) => `Excluir venta ${clave}`,
  avisoExcluir:
    "La venta no irá en el archivo y SUNAT puede ver un salto en la numeración. Puedes restaurarla después.",
  avisoExcluirAnulada: "Si está anulada o de baja, no la excluyas: debe ir en 0.00.",
  /** 059a (R-13): las notas vigentes que modifican a la venta; `total` las cuenta todas y `notas` trae hasta 10. */
  notasDeExcluida: (venta: string, { total, notas }: Pick<NotasDeVentaDto, "total" | "notas">) => {
    const claves = notas.map((n) => (n.manual ? `${n.comprobante} (a mano: se quita)` : n.comprobante));
    const lista =
      total > claves.length
        ? `${claves.join(", ")} y ${total - claves.length} más`
        : claves.length > 1
          ? `${claves.slice(0, -1).join(", ")} y ${claves.at(-1)}`
          : claves.join("");
    // Las manuales no se excluyen, se quitan. Con más de 10 solo se conocen las listadas: no se puede decir «todas».
    const manuales = notas.filter((n) => n.manual).length;
    const una = total === 1;
    const revisa =
      manuales === 0
        ? una ? "va excluida" : "van excluidas"
        : manuales === total
          ? una ? "la quitas" : "las quitas"
          : "van excluidas o las quitas";
    return `${lista} ${una ? "modifica" : "modifican"} a ${venta}, que vas a excluir. Revisa si también ${revisa}.`;
  },
  motivoExclusion: "Motivo (obligatorio, hasta 200 caracteres)",
  motivoExclusionInvalido: "Escribe un motivo de 1 a 200 caracteres en una sola línea.",
  ventaExcluida: "Venta excluida del archivo.",
  restaurar: "Restaurar",
  confirmarRestaurar: (clave: string) =>
    `¿Restaurar la venta ${clave}? Volverá a validarse y a incluirse en el archivo.`,
  ventaRestaurada: "Venta restaurada.",
  errorRestaurar: "No se pudo restaurar la venta.",
  noSeUbico: "No se encontró la venta en la lista del periodo.",
  marcaExcluida: "Excluida",
  motivoDeExclusion: (motivo: string) => `Motivo: ${motivo}`,
  exportar: "Exportar a Excel",
  exportando: "Exportando…",
  errorExportar: "No se pudo exportar el Excel.",
  errores: {
    periodo_generado: "El periodo ya está generado: reábrelo para modificarlo.",
    periodo_revisado:
      "El periodo está revisado: solo quien puede aprobar y generar lo modifica.",
    cliente_archivado: "El cliente está archivado y es de solo lectura.",
    estado_invalido: "El estado del periodo cambió. Se recargó la pantalla.",
    requiere_confirmacion_enviado:
      "SUNAT ya tiene esa versión: confirma el aviso para reabrir el periodo.",
    envio_en_curso: "Hay un envío a SUNAT en curso de este periodo: espera a que termine.",
    no_excluible: "Esta venta la agregaste a mano: usa «Quitar».",
    ya_excluida: "La venta ya está excluida.",
    no_excluida: "La venta no está excluida.",
    // Spec 059b: rechazos al cambiar los montos.
    venta_excluida: "Restaura la venta antes de cambiar sus montos.",
    montos_sin_confirmar: "Primero confirma si los montos están en dólares o en soles.",
    montos_ya_confirmados: MENSAJES_COMPRAS.rechazoMasiva.montos_ya_confirmados,
    venta_sin_tipo_cambio:
      "La venta está en dólares y no tiene tipo de cambio: no se puede corregir. Exclúyela o corrígela en el origen.",
    version_obsoleta: "Otra persona cambió esta venta. Revisa los montos y vuelve a intentarlo.",
    sin_cambios: "La venta ya tiene esos montos: no hay nada que cambiar.",
    solicitud_invalida: "Revisa los datos: la solicitud no es válida.",
  } as Readonly<Record<string, string>>,
  motivosTrabajo: {
    sunat_no_responde: "SUNAT no responde",
    credencial_invalida: "Credencial inválida",
    datos_invalidos: "Datos inválidos",
    portal_cambio: "El portal de SUNAT cambió",
    interrumpido: "Interrumpido",
    acceso_retirado: "Acceso retirado",
    cancelado_usuario: "Cancelado por el usuario",
    error_interno: "Error interno",
    marcado_por_sunat: "SUNAT marcó el mensaje como leído al abrirlo (no se reintenta)",
    credencial_ilegible: "No se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente.",
    rango_no_soportado: MENSAJES_ARCHIVO_SIRE.rangoNoSoportado,
  },
} as const;

// Spec 060a (R-6): única lista de los montos de una venta, en el orden en que la muestran todas las vistas. Las
// etiquetas son `MENSAJES_VENTAS.campos`.

export const COLUMNAS_MONTO_VENTA = [
  "baseGravada",
  "descuentoBase",
  "igv",
  "descuentoIgv",
  "exportacion",
  "exonerada",
  "inafecta",
  "isc",
  "baseIvap",
  "ivap",
  "icbper",
  "otros",
  "total",
] as const satisfies readonly (keyof MontosVentaDto)[];

export type ColumnaMontoVenta = (typeof COLUMNAS_MONTO_VENTA)[number];
export type ComponenteVenta = Exclude<ColumnaMontoVenta, "total">;

/** Los doce componentes: todo menos el total. */
export const COMPONENTES_VENTA = COLUMNAS_MONTO_VENTA.filter((c): c is ComponenteVenta => c !== "total");

const esOpcional = (c: ColumnaMontoVenta): c is ColumnaVentaOpcional =>
  (COLUMNAS_VENTA_OPCIONALES as readonly string[]).includes(c);

/** Los componentes de siempre; los demás son los `COLUMNAS_VENTA_OPCIONALES`. */
export const COMPONENTES_FIJOS_VENTA = COMPONENTES_VENTA.filter((c) => !esOpcional(c));

/** Columnas de grilla y resumen: una opcional sale solo si el servidor dice que el periodo la usa. */
export const columnasVisiblesVenta = (enUso: readonly ColumnaVentaOpcional[] = []): ColumnaMontoVenta[] =>
  COLUMNAS_MONTO_VENTA.filter((c) => !esOpcional(c) || enUso.includes(c));

/**
 * Spec 072 (R-8): agregada con montos en dólares que hay que confirmar. Sin `estadoMontos` (servidor anterior) cuenta como en
 * soles; en 0.00 no hay nada que confirmar.
 */
export const estaPorConfirmar = (v: Pick<VentaDto, "estadoMontos" | ColumnaMontoVenta>): boolean =>
  v.estadoMontos === "por_confirmar" && !COLUMNAS_MONTO_VENTA.every((c) => iguales(v[c], "0.00"));

const codigoDe = (datos: unknown): string =>
  (datos as { codigo?: string } | null)?.codigo ?? "";

/**
 * Mensaje visible de un error al justificar o agregar. `texto400` es el que corresponde a un 400 de esa
 * acción; nunca se muestra el cuerpo de la respuesta.
 */
export function mensajeDeErrorVentas(
  status: number,
  datos: unknown,
  texto400: string,
): string {
  if (status === 400) return texto400;
  if (status === 403) {
    return codigoDe(datos) === "periodo_revisado"
      ? MENSAJES_VENTAS.errores.periodo_revisado!
      : MENSAJES.sinPermiso;
  }
  if (status === 409) {
    const codigo = codigoDe(datos);
    if (codigo === "cliente_archivado") return MENSAJES_VENTAS.clienteArchivado;
    if (codigo === "duplicado") return MENSAJES_VENTAS.ventaDuplicada;
    if (codigo === "periodo_generado") return MENSAJES_VENTAS.errores.periodo_generado!;
  }
  return MENSAJES.errorGeneral;
}

/** Mensaje visible de un error de la vista previa o de la confirmación de la importación. */
export function mensajeDeErrorImportacionVentas(
  status: number,
  datos: unknown,
): string {
  const codigo = codigoDe(datos);
  const delArchivo = mensajeDeArchivoSire(status, datos);
  if (delArchivo !== null) return delArchivo;
  if (status === 403) {
    return codigo === "periodo_revisado"
      ? MENSAJES_VENTAS.errores.periodo_revisado!
      : MENSAJES.sinPermiso;
  }
  if (status === 409 && codigo === "cliente_archivado")
    return MENSAJES_VENTAS.clienteArchivado;
  if (status === 409 && codigo === "periodo_generado")
    return MENSAJES_VENTAS.errores.periodo_generado!;
  return MENSAJES.errorGeneral;
}

/** Nombre del tipo de comprobante (catálogo 01 de SUNAT) para el `title` de las celdas; `undefined` si no se conoce. */
export const NOMBRE_TIPO_COMPROBANTE: Readonly<Record<string, string>> = {
  "01": "Factura",
  "03": "Boleta de venta",
  "07": "Nota de crédito",
  "08": "Nota de débito",
};

/** `AAAAMM` con mes 01 a 12. */
export const PERIODO_VALIDO = /^\d{4}(0[1-9]|1[0-2])$/;

/** Entero con puntos de miles («5001» → «5.001»). Solo para contadores de filas, nunca para montos. */
export const conMiles = (n: number): string =>
  String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** Filtros de la grilla tal como se escriben (cadenas; vacío = sin filtro). */
export interface FiltrosGrilla {
  q: string;
  tipo: string;
  serie: string;
  min: string;
  max: string;
}

export const SIN_FILTROS: FiltrosGrilla = {
  q: "",
  tipo: "",
  serie: "",
  min: "",
  max: "",
};

const base = (clienteId: string, periodo: string): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/ventas`;

/** Query de la grilla: solo manda lo que tiene valor; los textos viajan tal cual, codificados por `URLSearchParams`. */
export function consultaDeGrilla(
  pagina: number,
  tamano: TamanoPaginaVentas,
  filtros: FiltrosGrilla,
): string {
  const q = new URLSearchParams();
  q.set("pagina", String(pagina));
  q.set("tamano", String(tamano));
  for (const clave of ["q", "tipo", "serie", "min", "max"] as const) {
    if (filtros[clave] !== "") q.set(clave, filtros[clave]);
  }
  return q.toString();
}

export const listarVentas = (
  clienteId: string,
  periodo: string,
  pagina: number,
  tamano: TamanoPaginaVentas,
  filtros: FiltrosGrilla,
): Promise<RespuestaApi<PaginaVentasDto>> =>
  api<PaginaVentasDto>(
    `${base(clienteId, periodo)}?${consultaDeGrilla(pagina, tamano, filtros)}`,
  );

export const obtenerResumenVentas = (
  clienteId: string,
  periodo: string,
): Promise<RespuestaApi<ResumenVentasConEstado>> =>
  api<ResumenVentasConEstado>(`${base(clienteId, periodo)}/resumen`);

export const obtenerCorrelatividad = (
  clienteId: string,
  periodo: string,
): Promise<RespuestaApi<CorrelatividadVentasDto>> =>
  api<CorrelatividadVentasDto>(`${base(clienteId, periodo)}/correlatividad`);

/** Descargas e importaciones del periodo, la más reciente primero. */
export const listarPropuestas = (
  clienteId: string,
  periodo: string,
): Promise<RespuestaApi<PropuestaVentasDto[]>> =>
  api<PropuestaVentasDto[]>(`${base(clienteId, periodo)}/propuestas`);

export const listarDiferencias = (
  clienteId: string,
  periodo: string,
  propuestaId: string,
): Promise<RespuestaApi<DiferenciaVentasDto[]>> =>
  api<DiferenciaVentasDto[]>(
    `${base(clienteId, periodo)}/propuestas/${encodeURIComponent(propuestaId)}/diferencias`,
  );

/** Encola la descarga: 202 `{trabajoId}`. */
export const descargarPropuesta = (
  clienteId: string,
  periodo: string,
): Promise<RespuestaApi<{ trabajoId: string }>> =>
  api<{ trabajoId: string }>(`${base(clienteId, periodo)}/descargar`, {
    method: "POST",
  });

export const justificarSalto = (
  clienteId: string,
  periodo: string,
  datos: SaltoJustificarInput,
): Promise<RespuestaApi<{ id: string }>> =>
  api<{ id: string }>(`${base(clienteId, periodo)}/saltos-justificados`, {
    method: "POST",
    body: datos,
  });

/** Revierte una justificación vigente (D8): 204. La fila queda con quién y cuándo la revirtió. */
export const revertirJustificacion = (
  clienteId: string,
  periodo: string,
  justificacionId: string,
): Promise<RespuestaApi<null>> =>
  api<null>(
    `${base(clienteId, periodo)}/saltos-justificados/${encodeURIComponent(justificacionId)}`,
    { method: "DELETE" },
  );

/** Quita una venta de origen `manual` (D5): 204. Las del SIRE no se pueden quitar (409). */
export const quitarVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<RespuestaApi<null>> =>
  api<null>(`${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}`, {
    method: "DELETE",
  });

export const agregarVenta = (
  clienteId: string,
  periodo: string,
  datos: VentaAgregarInput,
): Promise<RespuestaApi<VentaDto>> =>
  api<VentaDto>(base(clienteId, periodo), { method: "POST", body: datos });

/** Vista previa de la importación: el archivo viaja como bytes crudos. */
export const vistaPreviaImportacion = (
  clienteId: string,
  periodo: string,
  archivo: Blob,
): Promise<RespuestaApi<VistaPreviaVentas>> =>
  api<VistaPreviaVentas>(`${base(clienteId, periodo)}/importar/vista-previa`, {
    method: "POST",
    cuerpoCrudo: archivo,
  });

export const confirmarImportacion = (
  clienteId: string,
  periodo: string,
  archivo: Blob,
): Promise<RespuestaApi<{ propuesta: PropuestaVentasDto }>> =>
  api<{ propuesta: PropuestaVentasDto }>(
    `${base(clienteId, periodo)}/importar/confirmar`,
    { method: "POST", cuerpoCrudo: archivo },
  );

// ---------------------------------------------------------------------------------------------
// Spec 012b (T15): estado del periodo de ventas y excluir/restaurar (P-1, P-8, P-9, D12)
// ---------------------------------------------------------------------------------------------

/** `/clientes/:clienteId/periodos/:periodo/ventas/:ventaId`. */
export const rutaDeVenta = (clienteId: string, periodo: string, ventaId: string): string =>
  `${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}`;

export interface ErrorEscrituraVentas {
  ok: false;
  status: number;
  /** Código del servidor, `""` si no hubo, o `"respuesta_invalida"` si la respuesta no cumplió el esquema. */
  codigo: string;
  mensaje: string;
}

export type ResultadoVentas<T> =
  | { ok: true; status: number; datos: T }
  | ErrorEscrituraVentas;

/** Mensaje visible por código del servidor y, si no se conoce, por estado HTTP. Nunca muestra el cuerpo. */
export function mensajeDeErrorEscrituraVentas(status: number, datos: unknown): string {
  const porCodigo = MENSAJES_VENTAS.errores[codigoDe(datos)];
  if (porCodigo !== undefined) return porCodigo;
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 404) return MENSAJES.noEncontrado;
  return MENSAJES.errorGeneral;
}

interface EsquemaVentas<T> {
  safeParse(valor: unknown): { success: boolean; data?: T };
}

export async function pedirVentas<T>(
  ruta: string,
  esquema: EsquemaVentas<T>,
  opciones: { method?: string; body?: unknown } = {},
): Promise<ResultadoVentas<T>> {
  let r;
  try {
    r = await api<unknown>(ruta, opciones);
  } catch {
    return { ok: false, status: 0, codigo: "respuesta_invalida", mensaje: MENSAJES.errorGeneral };
  }
  if (!r.ok) {
    return {
      ok: false,
      status: r.status,
      codigo: codigoDe(r.datos),
      mensaje: mensajeDeErrorEscrituraVentas(r.status, r.datos),
    };
  }
  const analizado = esquema.safeParse(r.datos);
  if (!analizado.success || analizado.data === undefined) {
    return {
      ok: false,
      status: r.status,
      codigo: "respuesta_invalida",
      mensaje: MENSAJES.errorGeneral,
    };
  }
  return { ok: true, status: r.status, datos: analizado.data };
}

/**
 * `POST …/ventas/:ventaId/moneda-montos` (spec 072, `sire.clasificar`): «Convertir a soles» o «Ya están en soles». Responde la
 * venta; la pantalla recarga la grilla.
 */
export const cambiarMonedaMontosVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
  datos: MonedaMontosVenta,
): Promise<ResultadoVentas<VentaDto>> =>
  pedirVentas(`${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}/moneda-montos`, esquemaVentaDto, {
    method: "POST",
    body: datos,
  });

/** `POST …/ventas/estado/revisar` (`sire.clasificar`). */
export const revisarPeriodoVentas = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoVentas<EstadoPeriodoRespuesta>> =>
  pedirVentas(`${base(clienteId, periodo)}/estado/revisar`, estadoPeriodoRespuestaSchema, {
    method: "POST",
  });

/** `POST …/ventas/estado/reabrir {estadoVisto}` (`sire.aprobar_generar`): 409 `estado_invalido` si ya cambió. */
export const reabrirPeriodoVentas = (
  clienteId: string,
  periodo: string,
  datos: ReabrirPeriodo,
): Promise<ResultadoVentas<EstadoPeriodoRespuesta>> =>
  pedirVentas(`${base(clienteId, periodo)}/estado/reabrir`, estadoPeriodoRespuestaSchema, {
    method: "POST",
    body: datos,
  });

/** La venta devuelta por excluir y restaurar: se comprueba su `exclusion`; la pantalla recarga la grilla. */
const esquemaVentaExcluida: EsquemaVentas<{ id: string }> = {
  safeParse(valor) {
    const v = valor as { id?: unknown; exclusion?: unknown } | null;
    if (typeof v?.id !== "string" || v.id === "") return { success: false };
    return exclusionVentaSchema.safeParse(v.exclusion ?? null).success
      ? { success: true, data: { id: v.id } }
      : { success: false };
  },
};

/** `POST …/ventas/:ventaId/excluir {motivo}` (`sire.clasificar`): 200 con la venta y su `exclusion`. */
export const excluirVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
  datos: ExcluirVentaInput,
): Promise<ResultadoVentas<{ id: string }>> =>
  pedirVentas(`${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}/excluir`, esquemaVentaExcluida, {
    method: "POST",
    body: datos,
  });

/** `POST …/ventas/:ventaId/restaurar` (`sire.clasificar`): cuerpo vacío. */
export const restaurarVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<ResultadoVentas<{ id: string }>> =>
  pedirVentas(`${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}/restaurar`, esquemaVentaExcluida, {
    method: "POST",
    body: {},
  });

const rechazoDeExcel = (status: number, datos: unknown): ErrorEscrituraVentas => ({
  ok: false,
  status,
  codigo: codigoDe(datos),
  mensaje: mensajeDeErrorEscrituraVentas(status, datos),
});

/** `GET …/ventas/exportar.xlsx` (`clientes.ver`, spec 059a): el periodo entero, sin filtros. */
export const exportarVentas = (
  clienteId: string,
  periodo: string,
): Promise<ArchivoExcel | ErrorEscrituraVentas> =>
  descargarExcel(
    `${base(clienteId, periodo)}/exportar.xlsx`,
    `ventas-${periodo}.xlsx`,
    rechazoDeExcel,
    (status) => ({ ok: false, status, codigo: "respuesta_invalida", mensaje: MENSAJES.errorGeneral }),
  );

/** Lo mínimo que se comprueba de la venta devuelta al editar sus datos para SUNAT; la grilla la pinta tal cual. */
const esquemaVentaDto: EsquemaVentas<VentaDto> = {
  safeParse(valor) {
    const v = valor as Partial<Record<keyof VentaDto, unknown>> | null;
    const ok =
      typeof v?.id === "string" && v.id !== "" &&
      typeof v.tipo === "string" && typeof v.serie === "string" && typeof v.numero === "string";
    return ok ? { success: true, data: valor as VentaDto } : { success: false };
  },
};

/**
 * `POST …/ventas/:ventaId/datos-sunat {datosOficiales}` (spec 043, T8b; R-8; mismo permiso que el alta manual): mezcla por dato
 * (`null` borra, nunca `{}`). Responde la `VentaDto` actualizada. Un 400 sin código se explica como solicitud inválida.
 */
export async function editarDatosSunatVenta(
  clienteId: string,
  periodo: string,
  ventaId: string,
  datosOficiales: DatosOficialesVentaEdicion,
): Promise<ResultadoVentas<VentaDto>> {
  const r = await pedirVentas(`${base(clienteId, periodo)}/${encodeURIComponent(ventaId)}/datos-sunat`, esquemaVentaDto, {
    method: "POST",
    body: { datosOficiales },
  });
  if (!r.ok && r.status === 400 && r.mensaje === MENSAJES.errorGeneral) {
    return { ...r, mensaje: MENSAJES_VENTAS.errores.solicitud_invalida! };
  }
  return r;
}

/**
 * Motivo legible por el que las escrituras de ventas están bloqueadas por el estado del periodo, o `null` si no lo
 * están (P-1, P-9): `generado` bloquea a todos; `revisado` solo a quien no tiene `sire.aprobar_generar`.
 */
export function bloqueoPorEstado(
  estado: "abierto" | "revisado" | "generado" | "enviado",
  aprobarGenerar: boolean,
): string | null {
  if (estado === "generado") return MENSAJES_VENTAS.soloLectura.generado;
  if (estado === "enviado") return MENSAJES_VENTAS.soloLectura.enviado;
  if (estado === "revisado" && !aprobarGenerar) {
    return MENSAJES_VENTAS.soloLectura.revisadoSinAprobar;
  }
  return null;
}
