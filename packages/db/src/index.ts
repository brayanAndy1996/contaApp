export { createDb } from "./client";
export type { ContappDb, ContextoTenant, OpcionesDb, ReposCuenta, RolApp, Tx } from "./client";
export {
  ConfiguracionDbError,
  ContextoInvalidoError,
  WithTenantAnidadoError,
} from "./errores";
export {
  estadoCredenciales,
  guardarSobre,
  leerSobre,
  listarParaReenvolver,
  reemplazarDekEnvuelta,
  registrarDescifrado,
} from "./credenciales/repositorio";
export type {
  CredencialConSobre,
  EstadoCredencial,
  ResultadoDescifrado,
  SobreGuardado,
  TipoCredencial,
  TxConsulta,
} from "./credenciales/repositorio";
export { CredencialRepoError } from "./credenciales/errores";
export { crearAuthRepo } from "./auth/repositorio";
export type {
  AceptacionExistente,
  AceptacionNueva,
  AuthRepo,
  CambioGlobalFila,
  ConfirmacionNueva,
  DatosPalabraGlobal,
  EdicionPalabraGlobal,
  DatosPlan,
  EstudioPlataforma,
  InvitacionVigente,
  LoginExitoArgs,
  LoginPreparado,
  PalabraGlobalFila,
  PlanFila,
  RecuperacionConsumida,
  RegistroConfirmado,
  RegistroSolicitud,
  RegistroVigente,
  SesionEmitida,
  SesionValida,
  SuscripcionAsignada,
  TipoLimite,
  FactorSesion,
} from "./auth/repositorio";
// Spec 029: segundo factor TOTP y sesiones del usuario (0078).
export { crearTotpRepo } from "./auth/totp";
export type {
  ConfirmarArgs,
  IntentoReservado,
  RecuperacionUsarArgs,
  ResultadoDesactivar,
  TotpFila,
  TotpRepo,
  VerificarExitoArgs,
} from "./auth/totp";
export { crearSesionesRepo } from "./auth/sesiones";
export type { SesionListada, SesionesRepo } from "./auth/sesiones";
export { AuthRepoError, PlataformaReglaError } from "./auth/errores";
export type { MotivoPlataforma } from "./auth/errores";
// Spec 005: repositorios de acceso (todos con la `tx` de withTenant como primer argumento).
export { clienteVisible, filtroAlcance } from "./acceso/alcance";
export type { Alcance } from "./acceso/alcance";
export { leerCliente, leerClientesPorIds, listarClientes } from "./acceso/clientes";
export type { ClienteLeido, ClienteListado } from "./acceso/clientes";
export {
  bloquearMiembro,
  bloquearMiembros,
  cambiarRol,
  definicionesDe,
  desactivar,
  listarMiembros,
  miembroActual,
  reactivar,
  ROLES_MIEMBRO,
} from "./acceso/miembros";
export type {
  DefinicionMiembro,
  MiembroActual,
  MiembroEstado,
  MiembroListado,
  RolMiembro,
  RolSistemaMiembro,
} from "./acceso/miembros";
// Spec 030: roles propios (escritura solo por las funciones de 0082).
export {
  bloquearRoles,
  eliminarRol,
  guardarRol,
  impactoRol,
  leerRol,
  listarRoles,
  usoRol,
} from "./acceso/roles";
export type {
  AlcanceRol,
  DatosRol,
  ImpactoRol,
  RolLeido,
  RolListado,
  UsoRol,
} from "./acceso/roles";
export {
  crearInvitacion,
  listarInvitaciones,
  nombreRolPropioDeInvitacion,
  reenviar,
  revocar,
  revocarPendientesDe,
} from "./acceso/invitaciones";
export type { InvitacionListada, NuevaInvitacion, RolQueConserva } from "./acceso/invitaciones";
export {
  asignar,
  asignarPorCliente,
  asignarPorUsuario,
  listarAsignaciones,
  retirar,
} from "./acceso/asignaciones";
export type {
  Anterior,
  AsignacionListada,
  Asignar,
  AsignarPorCliente,
  AsignarPorUsuario,
  TipoAsignacion,
} from "./acceso/asignaciones";
export { AccesoReglaError, AccesoRepoError } from "./acceso/errores";
export type { MotivoRegla } from "./acceso/errores";
export * as schema from "./schema";
export { auditoriaDescifrado, credencial } from "./schema/credenciales";
export { SEED } from "./seed/datos";
// Spec 008: trabajos (job_registro con la `tx` de withTenant; sistema.*, auth.purgar y config con la de withSistema).
export {
  contarPendientes,
  encolarLoteXml,
  insertarTrabajo,
  leerTrabajo,
  listarTrabajos,
  posicion,
  purgarTerminados,
  resumenTrabajos,
  revalidarEncolado,
  siguienteDisponible,
  siguientesDisponibles,
  trabajoVivoPorClave,
  transicionar,
} from "./trabajos/registro";
export type {
  CamposTransicion,
  GuardaTransicion,
  LoteXml,
  OpcionesInsertar,
  CanalTrabajo,
  ColaTrabajo,
  EstadoTrabajo,
  FiltrosTrabajos,
  MotivoTrabajo,
  NuevoTrabajo,
  PrioridadTrabajo,
  Revalidable,
  ResumenTrabajoDb,
  TrabajoFila,
  TrabajoVistaDb,
} from "./trabajos/registro";
export { leerConfig } from "./trabajos/config";
export type { ConfigCola } from "./trabajos/config";
export {
  estudiosBuzon,
  estudiosConTrabajos,
  estudiosIds,
  purgarAuth,
  renovarCiclo,
  soltarCiclo,
  tomarCiclo,
} from "./trabajos/sistema";
export type { CicloBuzon } from "./trabajos/sistema";
export type { ConteosPurga, RetencionesAuth } from "./trabajos/sistema";
export { TrabajosRepoError } from "./trabajos/errores";
export {
  estadoCredencial,
  leerEstadoCredenciales,
  marcarCredencialInvalida,
  marcarCredencialVerificada,
  versionCredencial,
} from "./credenciales/estado";
export type {
  EstadoCredencialLeido,
  EstadoDeCredencial,
  MotivoEstadoCredencial,
} from "./credenciales/estado";
export { configSistema, jobRegistro } from "./schema/trabajos";
// Spec 006: planes y cupo (todos con la `tx` de withTenant como primer argumento).
export { bloquearCupo, contarRucs, contarUsuarios, leerLimites } from "./planes/cupo";
export type { ConteoUsuarios, LimitesPlan } from "./planes/cupo";
export { usoDelEstudio } from "./planes/uso";
export type { UsoDelEstudio } from "./planes/uso";
export { PlanesRepoError } from "./planes/errores";
export { adminPlataforma, plan, suscripcion } from "./schema/planes";
// Spec 007a: repositorios de clientes (todos con la `tx` de withTenant como primer argumento).
export {
  archivarCliente,
  completarDatosRuc,
  crearCliente,
  editarCliente,
  leerClienteDto,
  listarClientesFiltrado,
  reactivarCliente,
  rucsExistentes,
} from "./clientes/repositorio";
export type { DatosCliente, FiltrosListado } from "./clientes/repositorio";
export { ClienteArchivadoError, RucDuplicadoError } from "./clientes/errores";
// Spec 037: eliminación definitiva de clientes (backend) y purga diaria con retención de auditoría (worker).
export { EliminacionError, cancelarEliminacion, solicitarEliminacion } from "./clientes/eliminacion";
export type { MotivoEliminacion } from "./clientes/eliminacion";
export {
  ESTADOS_PURGA,
  barridosPendientes,
  eliminacionesPendientes,
  marcarArchivosPurgados,
  purgarCliente,
  retenerAuditoria,
} from "./clientes/purga";
export type { EliminacionPendiente, EstadoPurga, ResultadoPurga } from "./clientes/purga";
// Spec 013: propuestas (encabezado inmutable de cada descarga o importación, común a ventas y compras) y ventas (todas
// con la `tx` de withTenant como primer argumento).
export {
  bloquearPeriodoLibro,
  crearPropuesta,
  insertarDiferencias,
  listarDiferencias,
  listarPropuestas,
} from "./propuestas/repositorio";
export type {
  DiferenciaFila,
  FuentePropuesta,
  LibroPropuesta,
  NuevaDiferencia,
  NuevaPropuesta,
  PropuestaFila,
} from "./propuestas/repositorio";
export { PropuestasRepoError } from "./propuestas/errores";
export { aplicarComplemento, hashContenido } from "./propuestas/complemento";
export type {
  EntradaComplemento,
  ExistenteComplementable,
  FilaComplementable,
  FilaParaHash,
  PlanComplementable,
  ResultadoComplemento,
} from "./propuestas/complemento";
export {
  existenteComplementable,
  prepararFilaVenta,
  serieEnMayusculas,
  TIPO_DOC_AUSENTE,
  tipoCambioConEscala,
} from "./ventas/preparacion";
export type { FilaVentaLegible } from "./ventas/preparacion";
export { leerExistentes, leerFilasVentas, leerFilaVenta, listarVentas, TOPE_TODAS } from "./ventas/lectura";
export { crearVentaManual, insertarVentas, quitarVentaManual } from "./ventas/escritura";
export { comprasQueGananModificado, completarDatosCompras, completarDatosVentas, editarDatosVenta, type FilaDatosSunat } from "./datos-sunat";
export { justificar, listarJustificados, revertirJustificacion } from "./ventas/justificados";
export { VentasRepoError } from "./ventas/errores";
export type {
  ContextoInsercionVentas,
  DatosJustificar,
  ExistenteVenta,
  FiltrosVentas,
  DatosExcluirVenta,
  EstadoPeriodoVenta,
  EstadoPeriodoVentas,
  ExcluidaVenta,
  ExclusionLeida,
  ExclusionVenta,
  Justificado,
  MonedaVenta,
  OrigenVenta,
  PaginaVentas,
  VentaFila,
  VentaNueva,
  AccionVersionVenta,
  DatosVersionVenta,
  MontosVentaDb,
  VersionVenta,
} from "./ventas/tipos";
export { propuesta, propuestaDiferencia } from "./schema/propuestas";
export { venta, ventaExclusion, ventaPeriodo, ventaSaltoJustificado, ventaVersion } from "./schema/ventas";
// Spec 059b: versiones de los montos de una venta (la 1 es `venta`). Las escrituras rechazan con VentasRepoError; 23505 = versión obsoleta.
// 072: `convertirVentaASoles` y `confirmarVentaEnSoles` sacan de «por confirmar» a una agregada en dólares.
export {
  confirmarVentaEnSoles,
  convertirVentaASoles,
  corregirVenta,
  leerVersionesVenta,
  ponerVentaEnCero,
  volverVentaAlOriginal,
} from "./ventas/versiones";
// Spec 012b: estado del periodo de ventas, exclusión de ventas del SIRE (desde 059a, con o sin error) y las listas del previo y del worker.
export { fijarEstadoPeriodoVentas, leerEstadoPeriodoVentas } from "./ventas/periodo";
export { exclusionVigente, excluirVenta, restaurarVenta } from "./ventas/exclusion";
export { leerExcluidasVentas, leerFilasReemplazoVentas } from "./ventas/filas-reemplazo";
// Spec 035: cruce de ventas con los emitidos en SOL (tablas solo de inserción y función acotada de 0089). Registrar con la `tx` del
// worker; leer el último cruce con la del backend.
export { ventaCruce, ventaCruceEmitido } from "./schema/ventas";
export { auditarSolicitudCruce, leerUltimoCruce, registrarCruce, TOPE_EMITIDOS_CRUCE } from "./ventas/cruce";
export type { CruceLeido, EmitidoNuevo, RegistrarCruceEntrada } from "./ventas/cruce";
// Spec 014: repositorios de compras (versiones inmutables con compare-and-set, operaciones con deshacer y rehacer, estado del
// periodo y lecturas del persistidor y de 012b; `evaluar`, `transformar` y `aFila` se inyectan porque este paquete no depende de
// `domain`) y las tablas de drizzle (versiones, operaciones, hallazgos y estado del periodo).
export { ComprasReglaError, ComprasRepoError } from "./compras/errores";
export { agregarCompra, crearVersion, descartar, insertarCompras } from "./compras/versiones";
export type { EntradaCrearVersion } from "./compras/versiones";
export {
  aplicarAccion,
  aplicarMasiva,
  deshacer,
  leerCompraIdsDeOperacion,
  rehacer,
} from "./compras/operaciones";
export { fijarEstadoPeriodo, leerEstadoPeriodo, periodoCerrado } from "./compras/periodo";
// Spec 044 (0098): auditoría de la importación de la propuesta de compras.
export { auditarImportacionCompras } from "./compras/importacion";
export { leerExistentesCompras, leerProveedoresConocidos } from "./compras/existentes";
export { leerFilasReemplazo } from "./compras/filas-reemplazo";
export {
  contarMontosUsd,
  idsDelFiltro,
  leerDetalleCompra,
  leerEstadosMontos,
  leerExtrasGrilla,
  leerHallazgosVigentes,
  leerLoteParaResumen,
  leerOrigenesCompras,
  listarCompras,
} from "./compras/lectura";
export type {
  CompraListada,
  CompraParaResumen,
  CursorListado as CursorListadoCompras,
  DetalleLeido as DetalleCompraLeido,
  ExtrasGrilla as ExtrasGrillaCompra,
  FiltrosListado as FiltrosListadoCompras,
  FiltrosSeleccion as FiltrosSeleccionCompras,
  HallazgoGuardadoFila as HallazgoGuardadoCompra,
  PaginaListado as PaginaListadoCompras,
  SegunHistorialLeido as SegunHistorialCompra,
  VersionHistorial as VersionHistorialCompra,
  VistaListado as VistaListadoCompras,
} from "./compras/lectura";
// Spec 058: columnas por las que se ordena el listado (lista cerrada).
export { ORDENES_LISTADO as ORDENES_LISTADO_COMPRAS } from "./compras/orden";
export type { OrdenListado as OrdenListadoCompras, SentidoListado as SentidoListadoCompras } from "./compras/orden";
export { COLUMNAS_MONTO as COLUMNAS_MONTO_COMPRA } from "./compras/tipos";
// Spec 043: datos para SUNAT (CAR, vencimiento, DAM, documento modificado, nombre del cliente) de una versión de compra o de una venta.
export type { DatosOficialesDb, DocumentoModificadoDb } from "./datos-oficiales";
export { columnasDeVenta } from "./datos-oficiales";
export type {
  ColumnaMontoCompra,
  CompraLeida,
  CompraNueva,
  DatosVersion as DatosVersionCompra,
  EstadoPeriodo as EstadoPeriodoCompra,
  EstadoPeriodoCompras,
  EstadoMontos,
  Evaluar as EvaluarCompra,
  ExistenteCompra,
  HallazgoNuevo as HallazgoCompra,
  IdentidadCompra,
  MarcaMonedaMontos,
  MontosCompra,
  ProveedorConocido,
  ResultadoAccion as ResultadoAccionCompra,
  ResultadoMasiva as ResultadoMasivaCompra,
  ResultadoPila as ResultadoPilaCompra,
  ResultadoTransformar as ResultadoTransformarCompra,
  Transformar as TransformarCompra,
  VersionFila as VersionCompra,
} from "./compras/tipos";
export {
  compra,
  compraHallazgo,
  compraOperacion,
  compraPeriodo,
  compraVersion,
} from "./schema/compras";
export type {
  CompraConXml,
  OrigenDocumentoXml,
  XmlParaEvaluar,
} from "./compras/tipos";
// Spec 016: XML de los comprobantes (guardar con P-6 y leer el vigente), estado de obtención, re-evaluación numerada y lecturas
// de la lupa. `packages/db` no parsea XML ni toca el storage: recibe el `detalle` del dominio y lo devuelve opaco.
export {
  guardarDocumentoXml,
  leerXmlVigente,
  normalizarIdentidadXml,
} from "./xml/documentos";
export type {
  EntradaDocumentoXml,
  IdentidadXml,
  ResultadoGuardarXml,
  XmlVigente,
} from "./xml/documentos";
export {
  ESTADOS_OBTENCION,
  fijarObtencion,
  leerObtencion,
  listarPorObtener,
} from "./xml/obtencion";
export type {
  EstadoObtencionXml,
  FilaPorObtener,
  ObtencionXml,
} from "./xml/obtencion";
export { reevaluarCompra, reevaluarComprobante, reevaluarLoteSiCambia, reevaluarSiCambia } from "./xml/reevaluar";
export type {
  BloqueoReevaluar,
  FuncionesReevaluar,
  ResultadoLoteReevaluado,
  ResultadoReevaluar,
} from "./xml/reevaluar";
export { leerDetalleXml } from "./xml/detalle";
export type { DetalleXmlLeido } from "./xml/detalle";
export { leerHistorialProveedor, TOPE_HISTORIAL } from "./xml/historial";
export type { CompraHistorialProveedor } from "./xml/historial";
export { compraEvaluacion } from "./schema/compras";
export { documentoXml, documentoXmlObtencion } from "./schema/xml";
// Spec 012b: versiones generadas del archivo de reemplazo (inmutables; solo el worker inserta) y su tabla.
export { ArchivosRepoError } from "./archivos/errores";
export { insertarVersion, ultimaVersion } from "./archivos/versiones";
export type { LibroArchivo, NuevaVersionArchivo, VersionArchivo } from "./archivos/versiones";
export { leerVersion, listarVersiones } from "./archivos/lectura";
// Spec 072 (R-7): avisos de moneda de los archivos generados antes de la marca `montos_en_soles`.
export { avisosMonedaDeArchivos } from "./archivos/avisos-moneda";
export type { AvisosMonedaArchivo } from "./archivos/avisos-moneda";
export { archivoGenerado } from "./schema/archivos";

// Spec 017 (T7): tablas de auditoría y notificaciones (RLS, grants, triggers y funciones en 0041–0043). Los repositorios son de T8.
export { auditoria } from "./schema/auditoria";
export { notificacion, planAviso } from "./schema/notificaciones";
// Spec 017: auditoría, notificaciones, autores y origen de alta (todos con la `tx` de withTenant como primer argumento).
export {
  leerCambiosDeOperacion,
  listarAuditoria,
  MAX_CLIENTES_OPCIONES,
  MAX_PAGINA_AUDITORIA,
  opcionesAuditoria,
  resolverUsuariosDeEntidades,
} from "./auditoria";
export type {
  ActorTipoAuditoria,
  CambioDeCompra,
  ClienteOpcion,
  ConsultaSelectorAuditoria,
  FilaAuditoria,
  FiltrosAuditoria,
  MiembroOpcion,
  OpcionesAuditoria,
  SelectorAuditoria,
  UsuariosDeEntidades,
  VersionCompraAuditada,
} from "./auditoria";
export {
  contarNoLeidas,
  destinatariosNuevos,
  listarNotificaciones,
  marcarLeida,
  marcarLeidasHasta,
  MAX_PAGINA_NOTIFICACIONES,
  purgarNotificaciones,
  TOPE_NO_LEIDAS,
} from "./notificaciones";
export type { FilaNotificacion, OpcionesNotificaciones, TipoNotificacion } from "./notificaciones";
export { resolverAutores } from "./acceso/autores";
export type { AutorResuelto } from "./acceso/autores";
export { marcarOrigenImportacion } from "./clientes/origen";

// Spec 021: reglas aprendidas (cliente y estudio), interruptores del motor, aporte al catálogo y la aplicación de R-HIS en la
// descarga (funciones acotadas de 0048 y, por lotes, 0052; solo el worker). Tablas de 0047–0049 aparte del índice del esquema.
export {
  aplicarReglaHistorial,
  aplicarReglasHistorial,
  LOTE_HISTORIAL,
  datosHistorial,
  editarRegla,
  eliminarRegla,
  esUuidRegla,
  fijarAporte,
  fijarReglaMotor,
  leerProveedoresConRegla,
  leerRegla,
  leerReglasMotor,
  listarReglas,
  recordarRegla,
  reglasHistorialVigentes,
} from "./reglas";
export type {
  AplicacionHistorial,
  CodigoRegla,
  DestinoRegla,
  EntradaEditar as EntradaEditarRegla,
  EntradaEliminar as EntradaEliminarRegla,
  EntradaRecordar as EntradaRecordarRegla,
  LecturaMotor as LecturaReglasMotor,
  OrigenRegla,
  ReglaFila,
  ReglaVigente,
} from "./reglas";
export type { HistorialDescarga } from "./compras/versiones";
export {
  CODIGOS_REGLA_MOTOR_BD,
  DESTINOS_REGLA_BD,
  ESTADOS_CANDIDATA_BD,
  ESTADOS_IMPORTACION_BD,
  MOTIVOS_IMPORTACION_BD,
  ORIGENES_REGLA_BD,
  estudioReglaMotor,
  estudioReglasConfig,
  reglaAceptacion,
  reglaAplicacion,
  reglaAprendida,
  reglaCandidata,
  reglaConfirmacion,
  reglaImportacion,
} from "./schema/reglas";
// Spec 033 (0090): catálogo global de proveedores, su historial y las correcciones R-ISC/R-ICB aceptadas.
export {
  ACCIONES_HISTORIAL_CATALOGO_BD,
  SENALES_CORRECCION_BD,
  correccionConfirmacion,
  proveedorGlobal,
  proveedorGlobalHistorial,
} from "./schema/catalogo";
// Spec 033 (0090-0091): marcas del catálogo para evaluar (backend y worker, en withTenant), confirmación de una corrección aceptada
// (backend) y el catálogo del super-admin (`auth.catalogo_*`, `catalogo_senales`). Errores solo con SQLSTATE.
export { CatalogoRepoError } from "./catalogo/errores";
export type { TxCatalogo } from "./catalogo/errores";
export { leerMarcasProveedores } from "./catalogo/marcas";
export type { DocProveedorCatalogo, MarcasProveedores } from "./catalogo/marcas";
export { confirmarCorreccion } from "./catalogo/confirmar";
export type { SenalCorreccion } from "./catalogo/confirmar";
export { crearCatalogoRepo } from "./catalogo/plataforma";
export type {
  AccionHistorialCatalogo,
  CatalogoRepo,
  HistorialCatalogo,
  ProveedorGlobal,
  ProveedorGlobalEdicion,
  ProveedorGlobalNuevo,
  SenalCatalogoFila,
} from "./catalogo/plataforma";
// Spec 025: aprendizaje de arranque (tablas de 0061, funciones acotadas de 0062). Iniciar, fijar el trabajo, listar, activar,
// reemplazar y descartar con la `tx` del backend; leer, completar y fallar con la del worker. T11a (0063): los proveedores con regla
// activa del cliente para R-STD, con la del worker.
export {
  activarCandidatas,
  AprendizajeRepoError,
  completarImportacion,
  descartarCandidatas,
  esUuidAprendizaje,
  fallarImportacion,
  fijarTrabajoImportacion,
  iniciarImportacion,
  leerImportacion,
  listarCandidatas,
  proveedoresConReglaActiva,
  reemplazarCandidata,
  ultimaImportacion,
} from "./aprendizaje";
export type {
  CandidataFila,
  CandidataNueva,
  ConflictoCandidata,
  EntradaActivar,
  EstadoCandidata,
  EstadoImportacion,
  GrupoCandidatas,
  ImportacionFila,
  ImportacionParaTrabajo,
  MotivoOmitida,
  PosicionCandidata,
  ProveedorConRegla,
  ResumenImportacion,
} from "./aprendizaje";
// Spec 027: gastos no deducibles (tablas y semilla de 0069, funciones acotadas de 0070). El contexto de R-GP (D-5) y la caché de CIIU
// se leen con la `tx` del backend o del worker; el diccionario, el umbral, las categorías y aprender se escriben con la del backend;
// la caché de CIIU con la del worker. Las funciones de plataforma del diccionario global están en el AuthRepo.
export {
  ACCIONES_HISTORIAL_GLOBAL_BD,
  CATEGORIAS_GND_BD,
  ORIGENES_PALABRA_BD,
  gndCiiu,
  gndClienteCategorias,
  gndConfig,
  gndGlobalDesactivada,
  gndGlobalHistorial,
  gndPalabraEstudio,
  gndPalabraGlobal,
} from "./schema/gastos";
export {
  agregarPalabra,
  aprender,
  cambiarEstadoGlobal,
  cambiarEstadoPalabra,
  ciiuPendientes,
  esUuidGastos,
  excepcionesSugeridas,
  fijarCategoriasCliente,
  fijarUmbral,
  GastosRepoError,
  guardarCiiu,
  leerCategoriasCliente,
  leerContextoGastos,
  leerGastosEstudio,
  leerGlosasCompra,
} from "./gastos";
export type {
  CategoriasClienteLeidas,
  ContextoGastosLeido,
  GastosEstudioLeido,
  PalabraContexto,
  ProveedorDoc,
} from "./gastos";
// Spec 026: prorrata (tablas solo de inserción de 0065, funciones acotadas de 0066). Registrar la obtención con la `tx` del worker;
// guardar y eliminar el mes manual, guardar la prorrata usada y todas las lecturas (también los totales de ventas) con la del backend.
export {
  ACCIONES_MES_MANUAL_BD,
  TIPOS_DECLARACION_BD,
  declaracionMensual,
  prorrataMesManual,
  prorrataObtencion,
  prorrataUsadaManual,
} from "./schema/prorrata";
export {
  eliminarMesManual,
  esUuidProrrata,
  guardarMesManual,
  guardarUsada,
  leerDeclaraciones,
  leerHistorialMes,
  leerManuales,
  leerTotalesVentasProrrata,
  leerUltimaObtencion,
  leerUsada,
  ProrrataRepoError,
  registrarDeclaraciones,
} from "./prorrata";
export type {
  DeclaracionFila,
  DeclaracionNueva,
  FilaUsdProrrata,
  ManualFila,
  ObtencionFila,
  TotalesVentasPeriodo,
  UsadaFila,
} from "./prorrata";
// Spec 023: buzón SOL (tablas y funciones acotadas en 0054–0056). Lectura y auditoría con la `tx` del backend; escritura, candidatos
// y encolado programado con la del worker; el candado del ciclo y los estudios vigentes (arriba) con la de withSistema.
export { buzonAdjunto, buzonAtencion, buzonEstadoCliente, buzonMensaje, buzonProgramacion } from "./schema/buzon";
export {
  actualizarConocidosBuzon,
  aplicarAtencionBuzon,
  auditarBuzon,
  bloquearEstadoBuzon,
  detalleAtencion,
  indicadorBuzon,
  listarBandeja,
  fallaPorCredencialBuzon,
  BuzonRepoError,
  candidatosBuzon,
  conocidosBuzon,
  elevarPrioridadBuzon,
  encolarBuzonProgramados,
  guardarContenidoBuzon,
  guardarEstadoCapturaBuzon,
  insertarMensajeBuzon,
  leerAdjuntoBuzon,
  leerEstadoBuzon,
  leerIdSunatBuzon,
  leerMensajeBuzon,
  listarMensajesBuzon,
  marcarRellenoBuzon,
  marcarSolicitudBuzon,
  relojBdBuzon,
  // Spec 075.
  candidatosAperturaBuzon,
  fijarLecturaCompleta,
  leerLecturaCompleta,
  marcarAperturaFallidaBuzon,
  TOPE_APERTURAS_REVISION_BD,
  HORAS_ENFRIAMIENTO_APERTURA_BD,
} from "./buzon";
export type {
  AccionAuditoriaBuzon,
  AdjuntoBuzon,
  AdjuntoGuardarBuzon,
  AtencionVigente,
  CandidatoBuzon,
  DetalleAtencionBuzon,
  DetalleMensajeBuzon,
  EntradaAtencionBuzon,
  EntradaMensajeBuzon,
  EstadoAtencionBuzon,
  EstadoBuzon,
  EventoAtencionBuzon,
  FilaBandejaBuzon,
  FiltroAtencionBuzon,
  FiltrosBandejaBuzon,
  IndicadorBuzon,
  LecturaCompletaBuzon,
  MensajeBuzonFila,
  PosicionBandeja,
  ResultadoAtencionBuzon,
} from "./buzon";
// Spec 028: avisos por correo y resumen diario (tablas de 0073, funciones acotadas de 0074). Preferencias con la `tx` del backend;
// envíos, avisos, destinatario, resumen, ciclo, token de baja y purga con la del worker. La baja sin sesión es `AuthRepo.aplicarBaja`.
export {
  ESTADOS_ENVIO_BD,
  MOTIVOS_OMITIDO_BD,
  ORIGENES_ENVIO_BD,
  TIPOS_AVISO_CORREO_BD,
  TIPOS_CORREO_BD,
  correoBajaToken,
  correoEnvio,
  correoEnvioAviso,
  correoPreferencia,
  correoProgramacion,
} from "./schema/correo";
export {
  CorreoRepoError,
  cerrarEnvio,
  cerrarResumenCorreo,
  crearResumenesCorreo,
  crearTokenBaja,
  encolarAvisosCorreo,
  estudiosCorreo,
  fijarPreferencias,
  leerAvisosEnvio,
  leerDestinatario,
  leerPreferencias,
  leerResumen,
  purgarCorreo,
  renovarCicloCorreo,
  soltarCicloCorreo,
  tomarCicloCorreo,
  tomarEnvio,
  tomarEnvioParaEnviar,
} from "./correo";
export type {
  AvisoEnvio,
  CicloCorreo,
  CierreEnvio,
  ClienteResumen,
  Destinatario,
  EnvioTomado,
  EnvioTomadoParaEnviar,
  EstadoCierre,
  EstadoPeriodoResumen,
  EstudioCorreo,
  MotivoEnvio,
  OrigenEnvio,
  ParametrosResumen,
  PlanCorreo,
  PreferenciasAFijar,
  PreferenciasLeidas,
  TipoCorreo,
} from "./correo";

// Spec 032 (T8): envío a SUNAT. Tablas (0106) y acceso para backend y worker: las escrituras solo por las funciones acotadas
// (`envio_sire_preparar`, `_confirmar`, `_transicionar` y `auth.estudio_escritura_sire_fijar`); errores con SQLSTATE y motivo.
export {
  envioConfirmacion,
  envioSire,
  envioSireError,
  ESTADOS_ENVIO_SIRE_BD,
  ESTADOS_ENVIO_SIRE_FINALES_BD,
  ESTADOS_ENVIO_SIRE_NO_FINALES_BD,
  OPERACIONES_ENVIO_SIRE_BD,
} from "./schema/envios";
export {
  confirmarEnvio,
  encolarConsultaTicket,
  envioEnCurso,
  EnviosRepoError,
  erroresDeEnvio,
  escrituraSireHabilitada,
  fijarEscrituraSire,
  leerConfirmacionEnvio,
  leerEnvio,
  listarEnvios,
  MAX_ERRORES_ENVIO_BD,
  MOTIVOS_ENVIO_SIRE,
  prepararEnvio,
  transicionarEnvio,
} from "./envios";
export type {
  ConfirmacionEnvioFila,
  ConsultaTicketEncolada,
  EnvioSireFila,
  ErrorSunatEnvio,
  EstadoEnvioSire,
  LibroEnvioSire,
  MotivoEnvioSire,
  OperacionEnvioSire,
  TxEnvios,
} from "./envios";
