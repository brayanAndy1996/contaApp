import {
  LIMITE_MAX_LISTADO,
  accionCompraRespuestaSchema,
  calcularRespuestaSchema,
  conAlgoVisible,
  deshacerRespuestaSchema,
  detalleCompraSchema,
  diferenciaComprasSchema,
  errorDuplicadoSchema,
  errorXmlSchema,
  errorFilaCambiadaSchema,
  errorRequiereDatoSchema,
  errorVersionObsoletaSchema,
  estadoPeriodoRespuestaSchema,
  informeMasivaSchema,
  listadoComprasSchema,
  motivoExclusionSchema,
  propuestaComprasSchema,
  resumenComprasSchema,
  textoDeUnaLinea,
  totalesComprasSchema,
  vistaSolesRespuestaSchema,
  type AccionCompraRespuesta,
  type AceptarSugerencia,
  type AgregarCompra,
  type CalcularCompra,
  type CalcularRespuesta,
  type CampoXmlAjeno,
  type ClasificarCompra,
  type CodigoRechazoMasiva,
  type CuadreCompra,
  type DescartarCompra,
  type DeshacerRespuesta,
  type DetalleCompra,
  type DecisionMonedaMontos,
  type DiferenciaComprasDto,
  type EditarCompra,
  type EstadoCompra,
  type EstadoMontosCompra,
  type EstadoPeriodoCompras,
  type EstadoPeriodoRespuesta,
  type ExcluirCompra,
  type FilaCompraVista,
  type FiltroMontosCompra,
  type HallazgoVista,
  type ReglaVista,
  type InformeDescarga,
  type InformeMasiva,
  type ListadoCompras,
  type OrdenCompras,
  type OrigenCompra,
  type SentidoOrden,
  type TotalesCompras,
  type MasivaAceptar,
  type MasivaClasificar,
  type MasivaExcluir,
  type MasivaMonedaMontos,
  type MasivaRestaurar,
  type PropuestaComprasDto,
  type ReabrirPeriodo,
  type RestaurarCompra,
  type ResumenComprasVista,
  type VistaCompras,
  type VistaSoles,
  type VistaSolesRespuesta,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { api } from "./api";
import { descargarExcel, type ArchivoExcel } from "./exportar-excel";
import { MENSAJES_ARCHIVO_SIRE, mensajeDeArchivoSire } from "./importar-sire";

// Cliente HTTP y textos de la pantalla de compras (spec 015, D-2, D-4). Habla con las rutas de 014
// (`/clientes/:clienteId/periodos/:periodo/compras`). Toda respuesta se valida con el esquema de
// `@contapp/shared`: si no calza, error genérico y nada a medias. Los montos son SIEMPRE cadenas del
// servidor; aquí no se convierten, suman ni comparan (eso es de `montos-compras.ts`).

export type {
  AccionCompraRespuesta,
  AceptarSugerencia,
  AgregarCompra,
  CalcularCompra,
  CalcularRespuesta,
  ClasificarCompra,
  CodigoRechazoMasiva,
  CuadreCompra,
  DecisionMonedaMontos,
  DescartarCompra,
  DeshacerRespuesta,
  DetalleCompra,
  DiferenciaComprasDto,
  EditarCompra,
  EstadoPeriodoCompras,
  EstadoMontosCompra,
  EstadoPeriodoRespuesta,
  ExcluirCompra,
  FilaCompraVista,
  FiltroMontosCompra,
  HallazgoVista,
  InformeDescarga,
  InformeMasiva,
  ListadoCompras,
  PropuestaComprasDto,
  ReabrirPeriodo,
  RestaurarCompra,
  ResumenComprasVista,
  VistaCompras,
  VistaSolesRespuesta,
};

// ---------------------------------------------------------------------------------------------
// Textos (una sola fuente para las piezas, las pruebas y la revisión)
// ---------------------------------------------------------------------------------------------

export const MENSAJES_COMPRAS = {
  titulo: "Compras",
  subtitulo: "Registro de Compras Electrónico (RCE) del SIRE",
  etiquetaPeriodo: "Periodo (AAAAMM)",
  periodoInvalido: "Ingresa un periodo válido (AAAAMM).",
  enlaceCompras: "Compras",
  enlaceVentas: "Ventas",
  cargandoPantalla: "Cargando…",
  cargando: "Cargando…",
  cargandoMas: (cargadas: number) => `Cargando… ${cargadas} compras`,
  cargaCompleta: (n: number) =>
    n === 1 ? "1 compra cargada" : `${n} compras cargadas`,
  errorCarga: "No se pudieron cargar las compras.",
  sinCompras: "No hay compras en este periodo.",
  sinResultados: "Ninguna compra coincide con los filtros.",
  sinPermisoVer: "No tienes permiso para ver las compras de este cliente.",

  // Solo lectura (D-13): el motivo legible que viaja en `ContextoCompras.soloLectura`.
  soloLectura: {
    clienteArchivado: "El cliente está archivado: las compras son de solo lectura.",
    sinPermiso: "No tienes permiso para modificar las compras.",
    revisadoSinAprobar:
      "El periodo está revisado: solo quien puede aprobar y generar lo modifica.",
    generado: "El periodo ya está generado: reábrelo para modificarlo.",
    // Spec 032 (P-10): SUNAT ya tiene esa versión; nadie modifica hasta reabrir con confirmación.
    enviado: "El periodo ya se envió a SUNAT: reábrelo para modificarlo.",
  },

  // Estado del periodo (D-13, D-14).
  estado: {
    abierto: "Abierto",
    revisado: "Revisado",
    generado: "Generado",
    enviado: "Enviado a SUNAT",
  } satisfies Record<EstadoPeriodoCompras, string>,
  marcarRevisado: "Marcar como revisado",
  confirmarRevisado:
    "¿Marcar el periodo como revisado? Solo quien puede aprobar y generar podrá modificarlo después.",
  reabrir: "Reabrir",
  confirmarReabrir: (estado: "revisado" | "generado" | "enviado") =>
    `¿Reabrir el periodo ${estado === "enviado" ? "enviado" : estado === "generado" ? "generado" : "revisado"}? Volverá a quedar abierto para modificarlo.`,
  // Spec 032 (U-3): reabrir un periodo `enviado` exige confirmar este aviso; el cuerpo lleva `confirmarEnviado: true`.
  avisoReabrirEnviado:
    "SUNAT ya tiene esa versión. Reabrir el periodo no cambia lo que SUNAT recibió: para corregirlo tendrás que generar y enviar de nuevo.",
  periodoRevisado: "Periodo marcado como revisado.",
  periodoReabierto: "Periodo reabierto.",
  estadoPorAutor: (fecha: string) => `Marcado el ${fecha} por`,

  // Descarga (D-12).
  descargar: "Descargar",
  reintentar: "Reintentar",
  enCola: (n: number) => `En cola · posición ${n}`,
  enColaSinPosicion: "En cola",
  ejecutando: "Descargando la propuesta…",
  descargaCancelada: "La descarga se canceló.",
  descargaFallida: "La descarga falló",
  resumenDescarga: (nuevas: number, distintas: number) =>
    `${nuevas} nuevas, ${distintas} distintas`,
  ultimaDescarga: (fecha: string) => `Última descarga: ${fecha}`,
  sinDescargas: "Aún no hay descargas de este periodo.",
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
  tituloDiferencias: "Diferencias de la última descarga",
  sinDiferencias: "La última descarga no trajo diferencias.",

  // Resumen (D-8).
  tituloResumen: "Resumen del periodo",
  tituloListado: "Compras del periodo",
  periodoEntero: "Periodo entero",
  columnaOriginal: "Original del SIRE",
  columnaVigente: "Vigente",
  columnaDiferencia: "Diferencia",
  conIgv: "Con IGV",
  sinIgv: "Sin IGV",
  filasConIgv: (n: number) =>
    n === 1 ? "1 compra con IGV" : `${n} compras con IGV`,
  filasSinIgv: (n: number) =>
    n === 1 ? "1 compra sin IGV" : `${n} compras sin IGV`,
  avisoSinConvertir: (n: number) =>
    n === 1
      ? "1 compra en USD no se incluye en el resumen: falta su tipo de cambio."
      : `${n} compras en USD no se incluyen en el resumen: falta su tipo de cambio.`,
  casilleros: {
    biDg: "Base DG",
    igvDg: "IGV DG",
    biDgng: "Base DGNG",
    igvDgng: "IGV DGNG",
    biDng: "Base DNG",
    igvDng: "IGV DNG",
    noGravado: "No gravado",
    isc: "ISC",
    icbper: "ICBPER",
    otrosTributos: "Otros tributos",
    total: "Total",
  },

  // Exportar (D-17 de 014).
  exportar: "Exportar a Excel",
  exportando: "Exportando…",
  errorExportar: "No se pudo exportar el Excel.",

  // Grilla (D-5, P-5, P-8).
  tablaCompras: "Compras del periodo",
  columnas: {
    tipo: "Tipo",
    comprobante: "Comprobante",
    proveedor: "Proveedor",
    fecha: "Fecha",
    moneda: "Moneda",
    tipoCambio: "Tipo de cambio",
    vencimiento: "Vencimiento",
    glosa: "Glosa",
    origen: "Origen",
    estado: "Estado",
    destino: "Destino",
    acciones: "Acciones",
    seleccionar: "Seleccionar",
    lupa: "Ver comprobante",
  },
  lupaDeshabilitada: "Disponible con el detalle del comprobante (016)",
  // Spec 058a (R-1 y R-3): celdas de las columnas nuevas, orden y edición sin columnas de montos.
  sinDato: "—",
  glosaMas: (n: number) => `y ${n} más`,
  estadosCompra: {
    ok: "OK",
    con_observacion: "Con observación",
    excluida: "Excluida",
  } satisfies Record<EstadoCompra, string>,
  origenesCompra: {
    a_mano: "A mano",
    sunat: "SUNAT",
    sunat_corregida: "SUNAT · corregida",
  } satisfies Record<OrigenCompra, string>,
  ordenarPorColumna: (columna: string) => `Ordenar por ${columna}`,
  editarSinMontos: "Muestra una columna de montos para editar",
  seleccionarFila: (comprobante: string) => `Seleccionar ${comprobante}`,
  seleccionarTodasVisibles: "Seleccionar las compras visibles",
  grupoConIgv: "Con IGV",
  grupoSinIgv: "Sin IGV",
  grupoExcluidas: "Excluidas",
  proveedorNuevo: "Proveedor nuevo",
  conAlerta: "Con alerta",
  agregada: "Agregada",
  excluida: "Excluida",
  clasificada: "Clasificada",
  porClasificar: "Por clasificar",
  destinos: {
    DG: "DG",
    DGNG: "DGNG",
    DNG: "DNG",
    Mixta: "Mixta",
    "Sin base": "Sin base",
  },
  destinoAyuda:
    "Destino según las bases con monto: DG (gravado), DGNG (mixto) o DNG (no gravado).",

  // Filtros y selección (D-4, D-8).
  filtros: "Filtros",
  vistas: {
    con_igv: "Con IGV",
    sin_igv: "Sin IGV",
    excluidas: "Excluidas",
  } satisfies Record<VistaCompras, string>,
  filtroAlertas: "Con alertas",
  filtroProveedorNuevo: "Proveedor nuevo",
  buscar: "Buscar por RUC, razón social o serie-número",
  seleccionadas: (n: number) => `${n} seleccionadas`,
  seleccionarDelFiltro: (n: number) => `Seleccionar las ${n} del filtro`,
  seleccionarDelFiltroCargando:
    "Espera a que termine la carga para seleccionar todas las del filtro.",
  seleccionarDemasiadas: (tope: number) =>
    `Hay más de ${tope} compras en el filtro: filtra más para seleccionarlas.`,
  limpiarSeleccion: "Quitar selección",
  seleccionSinCargar:
    "Aún faltan cargar compras seleccionadas: espera a que termine la carga.",

  // Edición por fila (D-6, D-16).
  editar: "Editar",
  guardando: "Guardando…",
  filaGuardada: "Cambios guardados.",
  edicionCancelada: "Edición cancelada.",
  totalLocal: "Total",
  cuadreNoVerificado: "Cuadre no verificado",
  descuadre: "No cuadra",
  cuadra: "Cuadra",
  montoMasDeDosDecimales:
    "El monto admite como máximo 2 decimales: corrígelo para guardarlo.",
  versionObsoleta:
    "Otra persona cambió esta compra. Se recargó la fila: revisa y repite.",
  editandoFila: (comprobante: string) => `Editando ${comprobante}`,
  ayudaEdicion:
    "Enter guarda la fila · Esc la cancela · Tab pasa a la siguiente celda · Flecha arriba o abajo guarda y cambia de fila",
  cambiosSinGuardar: "Hay cambios sin guardar",
  celdaDe: (celda: string, comprobante: string) => `${celda} de ${comprobante}`,
  explicacionCelda: (celda: string, texto: string) => `${celda}: ${texto}`,
  pegarRango:
    "Solo se puede pegar un valor en la celda; no se pegan varias celdas a la vez.",

  // Acciones por fila (D-7, D-10, D-11).
  clasificar: "Clasificar",
  clasificarComo: (destino: string) => `Clasificar como ${destino}`,
  aceptarSugerencia: "Aceptar sugerencia",
  aceptar: "Aceptar",
  aceptarSugerencias: "Aceptar sugerencias",
  excluir: "Excluir",
  restaurar: "Restaurar",
  descartar: "Descartar",
  historial: "Historial",
  confirmar: "Confirmar",
  cancelar: "Cancelar",
  guardar: "Guardar",
  cerrar: "Cerrar",
  motivoExclusion: "Motivo",
  motivoObligatorio: "Escribe el motivo de la exclusión.",
  sinMotivo: "Sin motivo registrado",
  motivoMaximo: "El motivo admite hasta 200 caracteres en una sola línea.",
  motivoCaracter:
    "El motivo tiene un carácter que no se puede guardar (un emoji incompleto, un salto de línea o una tabulación). Bórralo y vuelve a escribirlo.",
  confirmarExcluirAgregada:
    "Esta compra se agregó a mano: excluirla equivale a descartarla. ¿Continuar?",
  confirmarDescartar: (comprobante: string) =>
    `¿Descartar la compra ${comprobante} agregada a mano?`,
  compraClasificada: "Compra clasificada.",
  compraExcluida: "Compra excluida.",
  compraRestaurada: "Compra restaurada.",
  compraDescartada: "Compra descartada.",
  sugerenciaAceptada: "Sugerencia aceptada.",
  /** «Volver a evaluar» solo existe con el periodo abierto (027). */
  sugerenciaViejaPeriodoCerrado:
    "La sugerencia quedó desactualizada y no se aplicó. Reabre el periodo, pulsa «Volver a evaluar» y revisa la sugerencia nueva.",
  confirmarSugerencia: "Esta sugerencia pide tu confirmación antes de aplicarse.",
  pedirGravado: "Monto gravado (base con IGV)",
  pedirDestino: "Destino de la compra",
  hallazgos: {
    "R-ISC": "ISC en la base",
    "R-ICB": "ICBPER en otro monto",
    "R-MIX": "Compra mixta",
    "R-RED": "Redondeo",
    "R-NEW": "Proveedor nuevo",
    "R-GP": "Glosa de gasto personal",
    "R-STD": "DNG por perfil",
  },

  // Masivas, informe, deshacer y rehacer (D-8, D-9, P-4).
  barraMasiva: "Acciones sobre la selección",
  aceptarRed: "Aceptar R-RED",
  aceptarRedSinSugerencia:
    "Ninguna de las compras seleccionadas tiene una sugerencia R-RED para aceptar.",
  aplicadas: (n: number) => (n === 1 ? "1 aplicada" : `${n} aplicadas`),
  rechazadas: (n: number) =>
    n === 1 ? "1 rechazada" : `${n} rechazadas`,
  informeMasivo: "Resultado de la acción masiva",
  tablaRechazadas: "Compras rechazadas",
  columnaMotivo: "Motivo",
  rechazoMasiva: {
    version_obsoleta: "Otra persona la cambió; se recargó la fila.",
    requiere_dato: "Necesita un dato: acéptala fila por fila.",
    revisar_de_nuevo: "La sugerencia quedó desactualizada: usa «Volver a evaluar» y revísala.",
    fila_excluida: "Está excluida.",
    no_masiva: "Su sugerencia no se acepta en masa: acéptala fila por fila.",
    no_excluida: "No está excluida.",
    solicitud_invalida: "La solicitud no es válida para esta compra.",
    no_encontrada: "La compra ya no existe.",
    montos_ya_confirmados: "No necesita este cambio: sus montos ya están confirmados.",
  } satisfies Record<CodigoRechazoMasiva, string>,
  deshacer: "Deshacer",
  rehacer: "Rehacer",
  confirmarDeshacerAjeno:
    "Se deshará la última operación del periodo, aunque no la hayas hecho en esta pantalla. ¿Continuar?",
  confirmarRehacerAjeno:
    "Se rehará la última operación deshecha del periodo, aunque no la hayas hecho en esta pantalla. ¿Continuar?",
  deshecho: (n: number) => `Se deshizo la operación (${n} compras).`,
  rehecho: (n: number) => `Se rehízo la operación (${n} compras).`,
  filaCambiada: "Otra persona cambió estas filas",
  verFilas: "Ver filas",
  nadaQueDeshacer: "No hay nada que deshacer.",
  nadaQueRehacer: "No hay nada que rehacer.",

  // Agregar compra (D-11, P-7) e Historial (P-6).
  agregarCompra: "Agregar compra",
  formularioAgregar: "Agregar compra",
  agregar: "Agregar",
  subirXml: "Subir XML",
  compraAgregada: "Compra agregada.",
  datosInvalidos: "Revisa los datos de la compra.",
  tipoCambioObligatorio: "El tipo de cambio es obligatorio en USD.",
  yaExisteEnPropuesta: "Ya existe en la propuesta",
  ubicarExistente: "Ubicar la compra existente",
  noSeUbico: "No se pudo ubicar la compra con los filtros actuales. Quita los filtros y vuelve a buscarla.",
  campos: {
    tipo: "Tipo",
    serie: "Serie",
    numero: "Número",
    tipoDoc: "Tipo de documento del proveedor",
    documento: "Documento del proveedor",
    razonSocial: "Razón social",
    fecha: "Fecha de emisión",
    moneda: "Moneda",
    tipoCambio: "Tipo de cambio",
  },
  tituloHistorial: "Historial de la compra",
  valorOriginal: "Valor original del SIRE",
  valorVigente: "Valor vigente",
  versiones: "Versiones",
  versionPor: (n: number, usuario: string, fecha: string) =>
    `Versión ${n} · ${usuario} · ${fecha}`,
  autorSire: "SIRE",
  accionesVersion: {
    original: "Original del SIRE",
    agregada: "Agregada a mano",
    clasificar: "Clasificada",
    editar: "Editada",
    sugerencia: "Sugerencia aceptada",
    excluir: "Excluida",
    restaurar: "Restaurada",
    deshacer: "Deshecha",
    rehacer: "Rehecha",
    historial: "Según historial",
    convertir_soles: "Convertida a soles",
    confirmar_soles: "Confirmada en soles",
    corregir: "Corregida",
  },

  // Spec 072: compras en dólares con los montos en soles.
  montosSoles: {
    notaLista: "Los montos están en soles (S/), también en las compras en dólares.",
    notaPorConfirmar: "Las marcadas «Por confirmar» todavía tienen sus montos en dólares.",
    estado: {
      en_soles: "Montos en soles",
      por_confirmar: "Montos en dólares, por confirmar",
      por_revisar: "Montos en soles, por revisar",
    } satisfies Record<EstadoMontosCompra, string>,
    celdaEnSoles: "en soles",
    celdaEnDolares: "en dólares",
    totalEnDolares: "en US$",
    marca: {
      por_confirmar: "Por confirmar",
      por_revisar: "Por revisar",
    } satisfies Record<FiltroMontosCompra, string>,
    ayudaMarca: {
      por_confirmar:
        "Compra agregada con los montos en dólares. Conviértela a soles o indica que ya están en soles.",
      por_revisar:
        "Compra del SIRE en dólares que se corrigió cuando la aplicación leía sus montos como dólares. Revísala.",
    } satisfies Record<FiltroMontosCompra, string>,
    filtro: {
      por_confirmar: "Montos por confirmar",
      por_revisar: "Montos por revisar",
    } satisfies Record<FiltroMontosCompra, string>,
    avisoPorConfirmar: (n: number) =>
      `${n === 1 ? "1 compra en dólares tiene" : `${n} compras en dólares tienen`} los montos por confirmar. ` +
      "Mientras tanto, el resumen los convierte con el tipo de cambio y no podrás generar el archivo. " +
      "Búscalas con el filtro «Montos por confirmar», en «Con IGV» y en «Sin IGV».",
    avisoPorRevisar: (n: number) =>
      `${n === 1 ? "1 compra en dólares está" : `${n} compras en dólares están`} por revisar: ` +
      "comprueba que sus montos en soles sean correctos y marca «Ya están en soles». " +
      "Búscalas con el filtro «Montos por revisar», en «Con IGV» y en «Sin IGV».",
    convertir: "Convertir a soles",
    yaEnSoles: "Ya están en soles",
    explicacionConvertir:
      "Los montos guardados están en dólares. Se convierten a soles con el tipo de cambio de cada compra.",
    explicacionYaEnSoles:
      "Úsalo si las cifras guardadas ya son soles. Las cifras no cambian y dejan de multiplicarse por el tipo de cambio.",
    explicacionRevisada: "Los montos no cambian. La compra deja de estar «Por revisar».",
    sePuedeDeshacer: "Puedes revertirlo con «Deshacer».",
    antes: "Antes",
    antesDolares: "Antes (dólares)",
    antesHoy: "Antes (así cuenta hoy)",
    despues: "Después (soles)",
    casillero: "Casillero",
    tipoCambio: (tc: string) => `Tipo de cambio ${tc}`,
    calculando: "Calculando los montos en soles…",
    errorVista: "No se pudo calcular el monto en soles. No se ha cambiado nada.",
    reintentarVista: "Volver a calcular",
    mostradas: (vistas: number, de: number) =>
      `Se muestran ${vistas} de ${de} compras. A las demás se les aplica lo mismo, cada una con su tipo de cambio.`,
    soloAplica: (n: number, de: number) =>
      `Se aplica a ${n} de las ${de} seleccionadas; las demás no cambian.`,
    confirmarConvertir: "Sí, convertir a soles",
    confirmarYaEnSoles: "Sí, ya están en soles",
    convertida: "Montos convertidos a soles.",
    confirmada: "Montos confirmados en soles.",
    historialDolares: (tc: string) => `Comprobante en dólares, tipo de cambio ${tc}.`,
    historialAntes:
      "Las versiones anteriores a «Convertida a soles» muestran los montos en dólares.",
  },
  tituloHallazgos: "Hallazgos",
  sinHallazgos: "Sin hallazgos.",

  // Errores por código del servidor (014). Nunca se muestra el código ni el cuerpo crudo.
  errores: {
    periodo_revisado:
      "El periodo está revisado: solo quien puede aprobar y generar lo modifica.",
    periodo_generado: "El periodo ya está generado: reábrelo para modificarlo.",
    cliente_archivado: "El cliente está archivado y es de solo lectura.",
    credencial_no_configurada:
      "Faltan las credenciales SOL o SIRE del cliente: configúralas para descargar.",
    version_obsoleta:
      "Otra persona cambió esta compra. Se recargó la fila: revisa y repite.",
    fila_excluida: "La compra está excluida: restáurala antes de modificarla.",
    // Spec 058b: corregir el tipo de cambio.
    montos_sin_confirmar: "Primero confirma si los montos están en dólares o en soles.",
    requiere_eleccion_soles: "Elige qué hacer con los soles antes de guardar.",
    no_excluida: "La compra no está excluida.",
    no_descartable: "Solo se pueden descartar las compras agregadas a mano.",
    duplicado: "Ya existe en la propuesta.",
    fila_cambiada: "Otra persona cambió estas filas: no se pudo completar.",
    nada_que_deshacer: "No hay nada que deshacer.",
    nada_que_rehacer: "No hay nada que rehacer.",
    revisar_de_nuevo:
      "La sugerencia quedó desactualizada y no se aplicó. Cierra esta ventana, pulsa «Volver a evaluar» en la pantalla de compras y revisa la sugerencia nueva.",
    requiere_dato: "La sugerencia necesita un dato adicional.",
    requiere_confirmacion: "La sugerencia pide confirmación.",
    estado_invalido: "El estado del periodo cambió. Se recargó la pantalla.",
    requiere_confirmacion_enviado:
      "SUNAT ya tiene esa versión: confirma el aviso para reabrir el periodo.",
    envio_en_curso: "Hay un envío a SUNAT en curso de este periodo: espera a que termine.",
    solicitud_invalida: "Revisa los datos: la solicitud no es válida.",
    resumen_fuera_de_rango:
      "No se pudo calcular el resumen: hay montos fuera de rango.",
    no_encontrada: MENSAJES.noEncontrado,
    no_encontrado: MENSAJES.noEncontrado,
    permiso_denegado: MENSAJES.sinPermiso,
    respuesta_invalida: MENSAJES.errorGeneral,
  } as Readonly<Record<string, string>>,
} as const;

const codigoDe = (datos: unknown): string => {
  const c = (datos as { codigo?: unknown } | null)?.codigo;
  return typeof c === "string" ? c : "";
};

/**
 * Mensaje visible de un error del backend, por código y, si el código no se conoce, por estado HTTP.
 * Nunca muestra el cuerpo de la respuesta ni el código.
 */
export function mensajeDeErrorCompras(status: number, datos: unknown): string {
  const porCodigo = MENSAJES_COMPRAS.errores[codigoDe(datos)];
  if (porCodigo !== undefined) return porCodigo;
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 404) return MENSAJES.noEncontrado;
  return MENSAJES.errorGeneral;
}

/** Spec 058a (R-4): qué decirle al usuario de un motivo que el esquema no admite; `null` si es válido. */
export function errorDeMotivo(motivo: string): string | null {
  if (motivoExclusionSchema.safeParse(motivo).success) return null;
  // Un medio emoji solo no cuenta como visible (059a), pero lo que falla es que ese carácter no se puede guardar.
  if (/\p{Cs}/u.test(motivo)) return MENSAJES_COMPRAS.motivoCaracter;
  if (!conAlgoVisible(motivo)) return MENSAJES_COMPRAS.motivoObligatorio;
  if (!textoDeUnaLinea(motivo)) return MENSAJES_COMPRAS.motivoCaracter;
  return MENSAJES_COMPRAS.motivoMaximo;
}

/**
 * Spec 058a (CA-5): el motivo de una exclusión tal como se muestra, o `null` si no lo tiene. Hasta la 058 la API
 * admitía `""`, así que un motivo en blanco cuenta como sin motivo.
 */
export function motivoRegistrado(motivo: string | null): string | null {
  return motivo?.trim() ? motivo : null;
}

/** Texto legible de un rechazo de una masiva; un código desconocido da el genérico. */
export function mensajeDeRechazoMasivo(codigo: string): string {
  const textos: Readonly<Record<string, string>> = MENSAJES_COMPRAS.rechazoMasiva;
  return textos[codigo] ?? MENSAJES.errorGeneral;
}

// ---------------------------------------------------------------------------------------------
// Tipos que consumen las demás piezas (plan, «Contratos»)
// ---------------------------------------------------------------------------------------------

/** `AAAAMM` con mes 01 a 12. */
export const PERIODO_VALIDO = /^\d{4}(0[1-9]|1[0-2])$/;

export const PERMISO_VER = "clientes.ver";
export const PERMISO_DESCARGAR = "sire.descargar";
export const PERMISO_CLASIFICAR = "sire.clasificar";
export const PERMISO_APROBAR_GENERAR = "sire.aprobar_generar";

export interface PermisosCompras {
  ver: boolean;
  descargar: boolean;
  clasificar: boolean;
  aprobarGenerar: boolean;
  /** `reglas.gestionar` (spec 021): sin él no se ofrece «Recordar». Solo oculta; el backend valida. */
  gestionarReglas?: boolean;
  /** `sire.enviar` (spec 032): sin él no hay botones de envío a SUNAT. Solo oculta; el backend valida. */
  enviar?: boolean;
}

/**
 * Lo que la página entrega a las piezas de acciones (se escriben en paralelo sin conocer la página).
 * `soloLectura` lleva el motivo legible; las piezas de escritura no se muestran o se deshabilitan con ese texto.
 */
export interface ContextoCompras {
  clienteId: string;
  periodo: string;
  permisos: PermisosCompras;
  estado: EstadoPeriodoCompras;
  soloLectura: string | null;
  recargarFila: (id: string) => Promise<unknown>;
  recargarFilas: (ids: string[]) => Promise<void>;
  recargarResumen: () => Promise<void>;
  /**
   * Las reglas aprendidas del cliente (spec 021), leídas una vez por la página con `GET …/reglas`; `recargar` las
   * vuelve a leer tras crear o actualizar una. Sin ellas (sin `reglas.gestionar` o sin cargar) no se ofrece «Recordar».
   */
  reglas?: {
    lista: readonly ReglaVista[];
    recargar: () => Promise<void>;
  };
}

/** Filtros del listado tal como los elige el usuario. */
export interface FiltrosCompras {
  vista: VistaCompras;
  alertas: boolean;
  proveedorNuevo: boolean;
  /** Solo las filas que aplicó R-HIS (spec 021). Opcional para no romper a quien arma los filtros a mano (ausente = false). */
  segunHistorial?: boolean;
  /** Solo las filas con el hallazgo R-STD (spec 025, D-8). Ausente = sin filtro; lo aplica el servidor. */
  regla?: "R-STD";
  /** Spec 072: solo las filas con los montos por confirmar o por revisar. Ausente = sin filtro. */
  montos?: FiltroMontosCompra;
  q: string;
}

export const FILTROS_INICIALES: FiltrosCompras = {
  vista: "con_igv",
  alertas: false,
  proveedorNuevo: false,
  segunHistorial: false,
  q: "",
};

/** Spec 058a (R-3): orden del listado; lo aplica el servidor. */
export interface OrdenListado {
  orden: OrdenCompras;
  sentido: SentidoOrden;
}

/** Bloque de la carga por cursor (D-4) y tope de filas que admite una selección o una masiva. */
export const TAMANO_BLOQUE = 1000;
export const TOPE_SELECCION = LIMITE_MAX_LISTADO;
/** Guarda contra un servidor que repita el cursor: 20.000 filas de tope de descarga ÷ 1.000 con holgura. */
const MAX_BLOQUES = 100;

// ---------------------------------------------------------------------------------------------
// Resultado y validación de respuestas (D-2)
// ---------------------------------------------------------------------------------------------

/** Columnas que el 422 `columna_sin_equivalente` de compras puede nombrar; cualquier otro valor no se muestra. */
const COLUMNAS_SIN_EQUIVALENTE = ["IMB", "Nro Final (Rango)"] as const;
type ColumnaSinEquivalente = (typeof COLUMNAS_SIN_EQUIVALENTE)[number];

export interface ErrorCompras {
  ok: false;
  status: number;
  /** Código del servidor, `""` si no hubo, o `"respuesta_invalida"` si la respuesta no cumplió el esquema. */
  codigo: string;
  mensaje: string;
  /** 409 `version_obsoleta`. */
  versionVigente?: number;
  /** 422 `columna_sin_equivalente` (060a): solo si es una de las columnas conocidas. */
  columna?: ColumnaSinEquivalente;
  /** 422 `requiere_dato`. */
  dato?: "gravado" | "destino";
  /** 409 `fila_cambiada`. */
  ids?: string[];
  /** 409 `duplicado`: la compra existente. */
  id?: string;
  /** 422 `xml_ajeno` (016): los campos de identidad que no coinciden. */
  campos?: CampoXmlAjeno[];
}

export type ResultadoCompras<T> =
  | { ok: true; status: number; datos: T }
  | ErrorCompras;

export interface Esquema<T> {
  safeParse(valor: unknown): { success: boolean; data?: T };
}

export function falla(status: number, datos: unknown): ErrorCompras {
  const error: ErrorCompras = {
    ok: false,
    status,
    codigo: codigoDe(datos),
    mensaje: mensajeDeErrorCompras(status, datos),
  };
  const columna = (datos as { columna?: unknown } | null)?.columna;
  const conocida = COLUMNAS_SIN_EQUIVALENTE.find((c) => c === columna);
  if (conocida !== undefined) error.columna = conocida;
  const obsoleta = errorVersionObsoletaSchema.safeParse(datos);
  if (obsoleta.success) error.versionVigente = obsoleta.data.versionVigente;
  const requiere = errorRequiereDatoSchema.safeParse(datos);
  if (requiere.success) error.dato = requiere.data.dato;
  const cambiada = errorFilaCambiadaSchema.safeParse(datos);
  if (cambiada.success) error.ids = cambiada.data.ids;
  const duplicado = errorDuplicadoSchema.safeParse(datos);
  if (duplicado.success) error.id = duplicado.data.id;
  const xml = errorXmlSchema.safeParse(datos);
  if (xml.success && xml.data.codigo === "xml_ajeno") error.campos = xml.data.campos;
  return error;
}

export const respuestaInvalida = (status: number): ErrorCompras => ({
  ok: false,
  status,
  codigo: "respuesta_invalida",
  mensaje: MENSAJES.errorGeneral,
});

export async function pedir<T>(
  ruta: string,
  esquema: Esquema<T>,
  opciones: { method?: string; body?: unknown; cuerpoCrudo?: Blob } = {},
): Promise<ResultadoCompras<T>> {
  let r;
  try {
    r = await api<unknown>(ruta, opciones);
  } catch {
    return respuestaInvalida(0);
  }
  if (!r.ok) return falla(r.status, r.datos);
  const analizado = esquema.safeParse(r.datos);
  if (!analizado.success || analizado.data === undefined) {
    return respuestaInvalida(r.status);
  }
  return { ok: true, status: r.status, datos: analizado.data };
}

export const esquemaTrabajo: Esquema<{ trabajoId: string }> = {
  safeParse(valor) {
    const id = (valor as { trabajoId?: unknown } | null)?.trabajoId;
    return typeof id === "string" && id !== ""
      ? { success: true, data: { trabajoId: id } }
      : { success: false };
  },
};

const esquemaPropuestas: Esquema<PropuestaComprasDto[]> = {
  safeParse(valor) {
    if (!Array.isArray(valor)) return { success: false };
    const datos: PropuestaComprasDto[] = [];
    for (const elemento of valor as unknown[]) {
      const p = propuestaComprasSchema.safeParse(elemento);
      if (!p.success) return { success: false };
      datos.push(p.data);
    }
    return { success: true, data: datos };
  },
};

const esquemaDiferencias: Esquema<DiferenciaComprasDto[]> = {
  safeParse(valor) {
    if (!Array.isArray(valor)) return { success: false };
    const datos: DiferenciaComprasDto[] = [];
    for (const elemento of valor as unknown[]) {
      const p = diferenciaComprasSchema.safeParse(elemento);
      if (!p.success) return { success: false };
      datos.push(p.data);
    }
    return { success: true, data: datos };
  },
};

// ---------------------------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------------------------

const base = (clienteId: string, periodo: string): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/compras`;

/** Ruta del listado de compras de un cliente y periodo (016: las rutas `desde-xml` cuelgan de aquí). */
export const rutaCompras = base;

export const rutaDe = (clienteId: string, periodo: string, compraId: string): string =>
  `${base(clienteId, periodo)}/${encodeURIComponent(compraId)}`;

/** Los filtros en la query: solo lo que tiene valor; los textos viajan codificados por `URLSearchParams`. */
function ponerFiltros(q: URLSearchParams, filtros: FiltrosCompras): void {
  q.set("vista", filtros.vista);
  if (filtros.alertas) q.set("alertas", "true");
  if (filtros.proveedorNuevo) q.set("proveedorNuevo", "true");
  if (filtros.segunHistorial) q.set("segunHistorial", "true");
  if (filtros.regla !== undefined) q.set("regla", filtros.regla);
  if (filtros.montos !== undefined) q.set("montos", filtros.montos);
  const busqueda = filtros.q.trim();
  if (busqueda !== "") q.set("q", busqueda);
}

/** Query del listado. Sin `orden`, el servidor usa el de siempre (fecha ascendente). */
export function consultaDeListado(
  filtros: FiltrosCompras,
  cursor?: string,
  limite: number = TAMANO_BLOQUE,
  orden?: OrdenListado,
): string {
  const q = new URLSearchParams();
  q.set("limite", String(limite));
  ponerFiltros(q, filtros);
  if (orden !== undefined) {
    q.set("orden", orden.orden);
    q.set("sentido", orden.sentido);
  }
  if (cursor !== undefined) q.set("cursor", cursor);
  return q.toString();
}

// ---------------------------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------------------------

export const listarCompras = (
  clienteId: string,
  periodo: string,
  filtros: FiltrosCompras,
  cursor?: string,
  limite: number = TAMANO_BLOQUE,
  orden?: OrdenListado,
): Promise<ResultadoCompras<ListadoCompras>> =>
  pedir(
    `${base(clienteId, periodo)}?${consultaDeListado(filtros, cursor, limite, orden)}`,
    listadoComprasSchema,
  );

/** Spec 058a (R-2): totales de todo lo filtrado, sumados por el servidor. No dependen del orden ni de la página. */
export function obtenerTotalesCompras(
  clienteId: string,
  periodo: string,
  filtros: FiltrosCompras,
): Promise<ResultadoCompras<TotalesCompras>> {
  const q = new URLSearchParams();
  ponerFiltros(q, filtros);
  return pedir(`${base(clienteId, periodo)}/totales?${q.toString()}`, totalesComprasSchema);
}

export interface OpcionesCarga {
  /** Al abortarla no se piden más bloques y lo que llegue después se descarta. */
  senal: AbortSignal;
  /** Cada bloque validado, en orden, solo mientras la carga siga vigente. */
  alBloque: (
    bloque: FilaCompraVista[],
    info: { primero: boolean; ultimo: boolean },
  ) => void;
  tamanoBloque?: number;
  /** Spec 058a: sin él, el de siempre (fecha ascendente). */
  orden?: OrdenListado;
}

export type ResultadoCarga =
  | { estado: "completa"; filas: number }
  | { estado: "cancelada" }
  | { estado: "error"; error: ErrorCompras };

/**
 * Carga el periodo por cursor en bloques de 1.000 hasta que `siguiente` sea `null` (D-4). La grilla puede usar
 * el primer bloque mientras llegan los demás. Cancelar (`senal`) detiene la carga y descarta la respuesta que
 * estuviera en vuelo: una respuesta vieja nunca llega a `alBloque`. Un bloque inválido o un cursor repetido
 * terminan en error sin pintar nada a medias; los bloques ya entregados siguen siendo válidos.
 */
export async function cargarPeriodo(
  clienteId: string,
  periodo: string,
  filtros: FiltrosCompras,
  o: OpcionesCarga,
): Promise<ResultadoCarga> {
  const tamano = o.tamanoBloque ?? TAMANO_BLOQUE;
  const cursores = new Set<string>();
  let cursor: string | undefined;
  let filas = 0;
  let bloques = 0;
  for (;;) {
    if (o.senal.aborted) return { estado: "cancelada" };
    const r = await listarCompras(clienteId, periodo, filtros, cursor, tamano, o.orden);
    if (o.senal.aborted) return { estado: "cancelada" };
    if (!r.ok) return { estado: "error", error: r };
    bloques += 1;
    filas += r.datos.filas.length;
    const siguiente = r.datos.siguiente;
    o.alBloque(r.datos.filas, { primero: bloques === 1, ultimo: siguiente === null });
    if (siguiente === null) return { estado: "completa", filas };
    if (cursores.has(siguiente) || bloques >= MAX_BLOQUES) {
      return { estado: "error", error: respuestaInvalida(r.status) };
    }
    cursores.add(siguiente);
    cursor = siguiente;
  }
}

export const obtenerResumenCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<ResumenComprasVista>> =>
  pedir(`${base(clienteId, periodo)}/resumen`, resumenComprasSchema);

export const listarPropuestasCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<PropuestaComprasDto[]>> =>
  pedir(`${base(clienteId, periodo)}/propuestas`, esquemaPropuestas);

export const listarDiferenciasCompras = (
  clienteId: string,
  periodo: string,
  propuestaId: string,
): Promise<ResultadoCompras<DiferenciaComprasDto[]>> =>
  pedir(
    `${base(clienteId, periodo)}/propuestas/${encodeURIComponent(propuestaId)}/diferencias`,
    esquemaDiferencias,
  );

export const obtenerDetalleCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
): Promise<ResultadoCompras<DetalleCompra>> =>
  pedir(rutaDe(clienteId, periodo, compraId), detalleCompraSchema);

/** Encola la descarga: 202 `{trabajoId}`. */
export const descargarCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<{ trabajoId: string }>> =>
  pedir(`${base(clienteId, periodo)}/descargar`, esquemaTrabajo, {
    method: "POST",
  });

export type ResultadoExportacion = ArchivoExcel | ErrorCompras;

/** Excel del periodo (`clientes.ver`). */
export const exportarCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoExportacion> =>
  descargarExcel(`${base(clienteId, periodo)}/exportar.xlsx`, `compras-${periodo}.xlsx`, falla, respuestaInvalida);

// ---------------------------------------------------------------------------------------------
// Escrituras por fila
// ---------------------------------------------------------------------------------------------

const accion = (
  clienteId: string,
  periodo: string,
  compraId: string,
  sufijo: string,
  body: unknown,
): Promise<ResultadoCompras<AccionCompraRespuesta>> =>
  pedir(`${rutaDe(clienteId, periodo, compraId)}/${sufijo}`, accionCompraRespuestaSchema, {
    method: "POST",
    body,
  });

export const clasificarCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: ClasificarCompra,
) => accion(clienteId, periodo, compraId, "clasificar", datos);

export const editarCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: EditarCompra,
) => accion(clienteId, periodo, compraId, "editar", datos);

export const aceptarSugerenciaCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: AceptarSugerencia,
) => accion(clienteId, periodo, compraId, "sugerencias/aceptar", datos);

export const excluirCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: ExcluirCompra,
) => accion(clienteId, periodo, compraId, "excluir", datos);

export const restaurarCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: RestaurarCompra,
) => accion(clienteId, periodo, compraId, "restaurar", datos);

export const descartarCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: DescartarCompra,
) => accion(clienteId, periodo, compraId, "descartar", datos);

/** Vista previa del total y del cuadre mientras se teclea (D-16): no escribe nada. */
export const calcularCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  datos: CalcularCompra,
): Promise<ResultadoCompras<CalcularRespuesta>> =>
  pedir(`${rutaDe(clienteId, periodo, compraId)}/calcular`, calcularRespuestaSchema, {
    method: "POST",
    body: datos,
  });

/** Agrega una compra a mano: 201 con la fila y su cuadre; 409 `duplicado` trae el `id` de la existente. */
export const agregarCompra = (
  clienteId: string,
  periodo: string,
  datos: AgregarCompra,
): Promise<ResultadoCompras<AccionCompraRespuesta>> =>
  pedir(base(clienteId, periodo), accionCompraRespuestaSchema, {
    method: "POST",
    body: datos,
  });

/** Spec 072: cómo quedan en soles unos montos en dólares. Los convierte el servidor; no escribe nada. */
export const vistaSolesCompra = (
  clienteId: string,
  periodo: string,
  datos: VistaSoles,
): Promise<ResultadoCompras<VistaSolesRespuesta>> =>
  pedir(`${base(clienteId, periodo)}/vista-soles`, vistaSolesRespuestaSchema, {
    method: "POST",
    body: datos,
  });

// ---------------------------------------------------------------------------------------------
// Masivas, deshacer y rehacer, estado del periodo
// ---------------------------------------------------------------------------------------------

type CuerpoMasiva =
  MasivaClasificar | MasivaAceptar | MasivaExcluir | MasivaRestaurar | MasivaMonedaMontos;

const masiva = (
  clienteId: string,
  periodo: string,
  sufijo: "clasificar" | "aceptar" | "excluir" | "restaurar" | "moneda-montos",
  body: CuerpoMasiva,
): Promise<ResultadoCompras<InformeMasiva>> =>
  pedir(`${base(clienteId, periodo)}/masivas/${sufijo}`, informeMasivaSchema, {
    method: "POST",
    body,
  });

export const masivaClasificarCompras = (
  clienteId: string,
  periodo: string,
  datos: MasivaClasificar,
) => masiva(clienteId, periodo, "clasificar", datos);

export const masivaAceptarCompras = (
  clienteId: string,
  periodo: string,
  datos: MasivaAceptar,
) => masiva(clienteId, periodo, "aceptar", datos);

export const masivaExcluirCompras = (
  clienteId: string,
  periodo: string,
  datos: MasivaExcluir,
) => masiva(clienteId, periodo, "excluir", datos);

export const masivaRestaurarCompras = (
  clienteId: string,
  periodo: string,
  datos: MasivaRestaurar,
) => masiva(clienteId, periodo, "restaurar", datos);

/** Spec 072: «Convertir a soles» y «Ya están en soles», de una o varias compras. */
export const masivaMonedaMontosCompras = (
  clienteId: string,
  periodo: string,
  datos: MasivaMonedaMontos,
) => masiva(clienteId, periodo, "moneda-montos", datos);

export const deshacerCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<DeshacerRespuesta>> =>
  pedir(`${base(clienteId, periodo)}/deshacer`, deshacerRespuestaSchema, {
    method: "POST",
  });

export const rehacerCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<DeshacerRespuesta>> =>
  pedir(`${base(clienteId, periodo)}/rehacer`, deshacerRespuestaSchema, {
    method: "POST",
  });

export const revisarPeriodoCompras = (
  clienteId: string,
  periodo: string,
): Promise<ResultadoCompras<EstadoPeriodoRespuesta>> =>
  pedir(`${base(clienteId, periodo)}/estado/revisar`, estadoPeriodoRespuestaSchema, {
    method: "POST",
  });

/** `estadoVisto` es el estado que vio quien reabre: si el periodo ya cambió, el servidor responde 409 `estado_invalido`. */
export const reabrirPeriodoCompras = (
  clienteId: string,
  periodo: string,
  datos: ReabrirPeriodo,
): Promise<ResultadoCompras<EstadoPeriodoRespuesta>> =>
  pedir(`${base(clienteId, periodo)}/estado/reabrir`, estadoPeriodoRespuestaSchema, {
    method: "POST",
    body: datos,
  });

// ---------------------------------------------------------------------------------------------
// Spec 044: importar el archivo real del SIRE (.txt o .zip) como propuesta de compras
// ---------------------------------------------------------------------------------------------

export const MENSAJES_IMPORTAR_COMPRAS = {
  ...MENSAJES_ARCHIVO_SIRE,
  // 422 columna_sin_equivalente (060a): compras tiene su propio texto; el de ventas no cambia.
  columnaSinEquivalente:
    "El archivo trae importes o datos en una columna que ContApp aún no maneja en compras. No se importó nada.",
  columnaSinEquivalenteDe: (columna: ColumnaSinEquivalente) =>
    `El archivo trae importes o datos en la columna «${columna}», que ContApp aún no maneja en compras. No se importó nada.`,
  titulo: "Importar propuesta de compras",
  enlaceImportar: "Importar propuesta",
  volverACompras: "Volver a compras",
  etiquetaPeriodo: "Periodo (AAAAMM)",
  periodoInvalido: "Ingresa un periodo válido (AAAAMM).",
  archivo: "Archivo del SIRE (.txt o .zip)",
  revisarArchivo: "Revisar archivo",
  confirmarImportacion: "Confirmar importación",
  cancelar: "Cancelar",
  validas: (n: number) => `Filas válidas: ${n}`,
  conError: (n: number) => `Filas con error: ${n}`,
  estadoFila: { valida: "Válida", conError: "Con error" },
  corregirFilas: "Corrige las filas con error: si alguna falla no se guarda nada.",
  filasOcultas: (n: number) =>
    `Se omiten ${n} filas válidas de la lista; las filas con error se muestran todas.`,
  motivos: { fila_invalida: "La fila no tiene el formato del archivo del SIRE." },
  // 202 { trabajoId }: la importación corre en segundo plano.
  enCola: "La importación quedó en cola. Cuando termine verás las compras del periodo.",
  verCompras: "Ver compras del periodo",
} as const;

/** Fila de la vista previa: solo número, estado y códigos de motivo; nunca el contenido del archivo. */
export interface FilaImportacionCompra {
  n: number;
  estado: "valida" | "error";
  motivos: string[];
  advertencias: string[];
}

export interface VistaPreviaImportacionCompras {
  filas: FilaImportacionCompra[];
  validas: number;
  conError: number;
  conAdvertencia: number;
}

const esquemaVistaPreviaImportacion: Esquema<VistaPreviaImportacionCompras> = {
  safeParse(valor) {
    const v = valor as Partial<VistaPreviaImportacionCompras> | null;
    const ok =
      v !== null &&
      typeof v === "object" &&
      Array.isArray(v.filas) &&
      typeof v.validas === "number" &&
      typeof v.conError === "number" &&
      v.filas.every(
        (f) =>
          typeof f?.n === "number" &&
          (f.estado === "valida" || f.estado === "error") &&
          Array.isArray(f.motivos),
      );
    return ok
      ? {
          success: true,
          data: {
            filas: v.filas!.map((f) => ({ ...f, advertencias: f.advertencias ?? [] })),
            validas: v.validas!,
            conError: v.conError!,
            conAdvertencia: v.conAdvertencia ?? 0,
          },
        }
      : { success: false };
  },
};

/** Mensaje visible de un error de la vista previa o de la confirmación; nunca el cuerpo de la respuesta. */
export function mensajeDeErrorImportacionCompras(error: ErrorCompras): string {
  if (error.status === 422 && error.codigo === "columna_sin_equivalente") {
    return error.columna === undefined
      ? MENSAJES_IMPORTAR_COMPRAS.columnaSinEquivalente
      : MENSAJES_IMPORTAR_COMPRAS.columnaSinEquivalenteDe(error.columna);
  }
  const delArchivo = mensajeDeArchivoSire(error.status, { codigo: error.codigo });
  if (delArchivo !== null) return delArchivo;
  return error.mensaje;
}

/** Vista previa de la importación: el archivo viaja como bytes crudos. */
export const vistaPreviaImportacionCompras = (
  clienteId: string,
  periodo: string,
  archivo: Blob,
): Promise<ResultadoCompras<VistaPreviaImportacionCompras>> =>
  pedir(`${base(clienteId, periodo)}/importar/vista-previa`, esquemaVistaPreviaImportacion, {
    method: "POST",
    cuerpoCrudo: archivo,
  });

/** Confirma la importación: 202 `{trabajoId}`; el trabajo corre en segundo plano. */
export const confirmarImportacionCompras = (
  clienteId: string,
  periodo: string,
  archivo: Blob,
): Promise<ResultadoCompras<{ trabajoId: string }>> =>
  pedir(`${base(clienteId, periodo)}/importar/confirmar`, esquemaTrabajo, {
    method: "POST",
    cuerpoCrudo: archivo,
  });

/** Motivo legible por el que no se puede importar por el estado del periodo, o `null` (P-1, P-9). */
export function bloqueoImportacionCompras(
  estado: EstadoPeriodoCompras,
  aprobarGenerar: boolean,
): string | null {
  if (estado === "generado") return MENSAJES_COMPRAS.soloLectura.generado;
  if (estado === "enviado") return MENSAJES_COMPRAS.soloLectura.enviado;
  if (estado === "revisado" && !aprobarGenerar) {
    return MENSAJES_COMPRAS.soloLectura.revisadoSinAprobar;
  }
  return null;
}
