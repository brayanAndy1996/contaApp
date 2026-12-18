// El previo de un archivo SIRE (spec 012b, D1, D2, D12; plan, Contratos: HTTP y Dominio). Lo comparten `GET …/previo` y el `POST`:
// una sola composición (`prepararArchivo` de `domain`, la misma del worker) para que lo que se ve sea lo que se genera, y la huella
// lo verifica. Solo lee; el que llama decide la transacción (`foto: true` en ambos casos). Nada de la petición entra a `prepararArchivo`:
// ni `registro` ni `permitirProvisional` (D2), y el `NODE_ENV` se lee en cada llamada.
import {
  leerClienteDto,
  leerEstadoPeriodo,
  leerEstadoPeriodoVentas,
  leerExcluidasVentas,
  leerFilasReemplazo,
  leerFilasReemplazoVentas,
  leerMarcasProveedores,
  leerProveedoresConocidos,
  leerReglasMotor,
  listarJustificados,
  normalizarIdentidadXml,
  ultimaVersion,
  type Alcance,
  type LibroArchivo,
  type Tx,
  type VentaFila,
} from "@contapp/db";
import {
  aResumenXml,
  compraLeidaAFila,
  DICCIONARIO_GLOSAS_BASE,
  DineroError,
  erroresDeFilaVenta,
  permiteProvisional,
  ventaAFila,
  type ArchivoPreparado,
  type AvisoArchivo,
  type CabeceraTxt,
  type DetalleXml,
  type ErrorPrevalidacion,
  type FilaReemplazo,
  type FilaReemplazoVenta,
  type ResumenXml,
} from "@contapp/domain";
import {
  MAX_ITEMS_PREVIO,
  type AvisoPrevioDto,
  type ErrorPrevioDto,
  type EstadoPeriodoRespuesta,
  type ExcluidaPrevioDto,
  type PrevioArchivoDto,
  type ResumenArchivoDto,
} from "@contapp/shared";
import { sha256Hex } from "@contapp/storage";
import { exigirCliente } from "../compras/apoyo.js";
import { ComprasError } from "../compras/errores.js";
import { exigir } from "../compras/escritura.js";
import { contextoGastos } from "../gastos/contexto.js";
import { respuestaEstado } from "../compras/periodo.service.js";
import { prepararSinDesborde } from "./desborde.js";

/** Una suma que no cabe en NUMERIC(14,2) es un error controlado (como en el resumen de 013 y 014), nunca un 500 (H-012b-2). */
const fueraDeRango = (): Error => new ComprasError("resumen_fuera_de_rango");

/** Lo que un previo necesita de la petición: el alcance del actor y el cliente, periodo y libro de la ruta. */
export interface EntradaPrevio {
  alcance: Alcance;
  clienteId: string;
  periodo: string;
  libro: LibroArchivo;
  /** `NODE_ENV` del servidor, leído por quien llama en cada petición; nunca de la petición. */
  nodeEnv: string | undefined;
}

/** El previo y los datos que el `POST` necesita para sus comprobaciones en orden. */
export interface PrevioCalculado {
  dto: PrevioArchivoDto;
  archivado: boolean;
  /** `true` si solo hay formatos provisionales y el entorno no los permite (D2). */
  formatoNoOficial: boolean;
}

/** Lo que se sabe del cliente y del periodo antes de leer las filas (para que el `POST` rechace barato). */
export interface ContextoPrevio {
  archivado: boolean;
  estado: EstadoPeriodoRespuesta;
}

const comprobante = (serie: string, numero: string): string => `${serie}-${numero}`;

function aResumenDto(r: ArchivoPreparado["resumen"]): ResumenArchivoDto {
  const i = r.impactoIgv;
  return {
    modificadas: r.modificadas,
    excluidas: r.excluidas,
    agregadas: r.agregadas,
    impactoIgv:
      "DG" in i
        ? { DG: i.DG.toString(), DGNG: i.DGNG.toString(), DNG: i.DNG.toString(), total: i.total.toString() }
        : { DG: null, DGNG: null, DNG: null, total: i.total.toString() },
    filasSinConvertir: [...r.filasSinConvertir],
  };
}

function aErrorDto(e: ErrorPrevalidacion, excluible: boolean, comprobanteDe: ComprobanteDe): ErrorPrevioDto {
  return {
    filaId: e.filaId,
    comprobante: comprobanteDe(e.filaId),
    codigo: e.codigo,
    campo: e.campo,
    destino: e.destino,
    explicacion: e.explicacion,
    diferencia: e.diferencia === null ? null : e.diferencia.toString(),
    excluible,
  };
}

const aAvisoDto = (a: AvisoArchivo, comprobanteDe: ComprobanteDe): AvisoPrevioDto => ({
  filaId: a.filaId,
  comprobante: comprobanteDe(a.filaId),
  codigo: a.codigo,
  explicacion: a.explicacion,
});

/** `SERIE-NUMERO` de la fila del error o aviso; `null` si no hay fila (o no se conoce). */
type ComprobanteDe = (filaId: string | null) => string | null;

/** Busca el comprobante por id de fila; la fila vigente manda sobre la original. */
function comprobantesDe(...grupos: ReadonlyArray<ReadonlyArray<{ id: string; comprobante: { serie: string; numero: string } }>>): ComprobanteDe {
  const mapa = new Map<string, string>();
  for (const g of grupos) for (const f of g) mapa.set(f.id, comprobante(f.comprobante.serie, f.comprobante.numero));
  return (filaId) => (filaId === null ? null : (mapa.get(filaId) ?? null));
}

/** Lo que `packages/db` entrega de una venta → fila de ventas del dominio (`excluida` = exclusión vigente). */
const filaDeVenta = (v: VentaFila): FilaReemplazoVenta => ventaAFila({ ...v, excluida: v.exclusion !== null });

interface Filas {
  preparado: ArchivoPreparado;
  /** Avisos del adaptador (razón social recortada) de las filas que van al TXT. */
  avisosAdaptador: AvisoArchivo[];
  /** Por id de fila: el `SERIE-NUMERO` para nombrar el error o el aviso. */
  comprobanteDe: ComprobanteDe;
  /** Por id de fila: si el error de esa fila se puede excluir (solo ventas; D12). */
  excluible: (filaId: string | null) => boolean;
  excluidas: ExcluidaPrevioDto[];
  excluidasOmitidas: number;
}

/** Identidad del comprobante de una compra (la que une una compra con su `documento_xml`). */
interface ComprobanteCompra {
  compraId: string;
  clienteId: string;
  tipoDoc: string;
  serie: string;
  numero: string;
  docNumero: string;
}

// El XML vigente (mayor `n`) de cada comprobante, por su identidad normalizada (RUC del emisor, tipo, serie y número sin ceros): la misma
// que usa `packages/db` al evaluar. Una sentencia por lote de 500; las compras sin XML no salen.
const SQL_XML_VIGENTES = `select x.compra_id, d.origen, d.detalle
  from jsonb_to_recordset($1::jsonb) as x(compra_id uuid, cliente_id uuid, ruc text, tipo text, serie text, numero text)
  cross join lateral (select y.origen, y.detalle from documento_xml y
    where y.cliente_id = x.cliente_id and y.ruc_emisor = x.ruc and y.tipo = x.tipo and y.serie = x.serie and y.numero = x.numero
    order by y.n desc limit 1) d`;
const LOTE_XML = 500;

/**
 * El resumen del XML vigente de cada compra para las reglas (016, P-4: el XML simulado solo entra con `XML_SIMULADO_EN_REGLAS=1`).
 * Un `detalle` con un monto ilegible se ignora (la fila se evalúa como sin XML). Es lo que R-GP necesita (027): sin XML no se puntúa.
 */
async function leerResumenesXml(tx: Tx, compras: readonly ComprobanteCompra[]): Promise<Map<string, ResumenXml>> {
  const salida = new Map<string, ResumenXml>();
  const simuladoEnReglas = process.env.XML_SIMULADO_EN_REGLAS === "1";
  for (let desde = 0; desde < compras.length; desde += LOTE_XML) {
    const lote = compras.slice(desde, desde + LOTE_XML).map((c) => {
      const i = normalizarIdentidadXml({ rucEmisor: c.docNumero, tipo: c.tipoDoc, serie: c.serie, numero: c.numero });
      return { compra_id: c.compraId, cliente_id: c.clienteId, ruc: i.rucEmisor, tipo: i.tipo, serie: i.serie, numero: i.numero };
    });
    const r = await tx.query<{ compra_id: string; origen: string; detalle: unknown }>(SQL_XML_VIGENTES, [JSON.stringify(lote)]);
    for (const f of r.rows) {
      if (f.origen === "simulado" && !simuladoEnReglas) continue;
      try {
        salida.set(f.compra_id, aResumenXml(f.detalle as DetalleXml));
      } catch (err) {
        if (!(err instanceof DineroError)) throw err;
      }
    }
  }
  return salida;
}

async function prepararCompras(tx: Tx, e: EntradaPrevio, cabecera: CabeceraTxt, permitir: boolean): Promise<Filas> {
  const porFila = new Map<string, AvisoArchivo[]>();
  const comprobantes = new Map<string, ComprobanteCompra>();
  const { original, vigente: vigenteSinXml } = await leerFilasReemplazo(tx, e.clienteId, e.periodo, (c) => {
    const r = compraLeidaAFila(c);
    if (r.avisos.length > 0) porFila.set(r.fila.id, r.avisos);
    comprobantes.set(c.id, {
      compraId: c.id,
      clienteId: c.clienteId,
      tipoDoc: c.tipoDoc,
      serie: c.serie,
      numero: c.numero,
      docNumero: c.docNumero,
    });
    return r.fila;
  });
  // 027 (D-5, CA-13): R-GP puntúa con el XML vigente y el contexto del estudio (diccionario, umbral, categorías, CIIU e historial), los
  // mismos de las acciones de la grilla. Solo avisa: nunca bloquea. Con R-GP apagada (021, R-8) no se lee ni el XML ni el contexto.
  const rGpApagada = (await leerReglasMotor(tx)).filas.some((f) => f.codigo === "R-GP" && !f.activa);
  const vivas = vigenteSinXml.filter((f: FilaReemplazo) => f.estado !== "excluida");
  // 033 (D-1, D-6): las marcas vigentes del catálogo global de los proveedores RUC 20 de las filas que van al TXT, en esta misma transacción.
  const marcas = await leerMarcasProveedores(
    tx,
    vivas.filter((f) => f.proveedor.tipo === "6").map((f) => f.proveedor.numero),
  );
  let vigente = vigenteSinXml;
  let gastos: Awaited<ReturnType<typeof contextoGastos>> | undefined;
  if (!rGpApagada) {
    const resumenes = await leerResumenesXml(tx, vivas.flatMap((f) => comprobantes.get(f.id) ?? []));
    vigente = vigenteSinXml.map((f: FilaReemplazo) => {
      const xml = resumenes.get(f.id);
      return xml === undefined ? f : { ...f, xml };
    });
    gastos = await contextoGastos(
      tx,
      e.clienteId,
      e.periodo,
      vivas.map((f) => ({ tipo: f.proveedor.tipo, numero: f.proveedor.numero })),
    );
  }
  // Un aviso por razón social recortada, solo de las filas que van al TXT (las excluidas no).
  const avisosAdaptador = vigente.filter((f: FilaReemplazo) => f.estado !== "excluida").flatMap((f) => porFila.get(f.id) ?? []);
  const conocidos = await leerProveedoresConocidos(tx, e.clienteId, e.periodo);
  const preparado = prepararSinDesborde(
    {
      libro: "compras",
      cabecera,
      original,
      vigente,
      reglas: {
        proveedoresConocidos: conocidos,
        proveedoresIsc: marcas.proveedoresIsc,
        proveedoresIcbper: marcas.proveedoresIcbper,
        diccionario: gastos === undefined ? DICCIONARIO_GLOSAS_BASE : gastos.diccionario,
        ...(gastos === undefined ? {} : { gastos }),
      },
      permitirProvisional: permitir,
    },
    fueraDeRango,
  );
  // En compras nada se excluye por error (la zapatilla cuenta en `resumen.excluidas`): D12 es solo de ventas del SIRE.
  return {
    preparado,
    avisosAdaptador,
    comprobanteDe: comprobantesDe(original, vigente),
    excluible: () => false,
    excluidas: [],
    excluidasOmitidas: 0,
  };
}

async function prepararVentas(tx: Tx, e: EntradaPrevio, cabecera: CabeceraTxt, permitir: boolean): Promise<Filas> {
  const { original, vigente } = await leerFilasReemplazoVentas(tx, e.clienteId, e.periodo, filaDeVenta);
  const saltos = (await listarJustificados(tx, e.clienteId, e.periodo)).map((j) => ({
    tipo: j.tipo,
    serie: j.serie,
    desde: j.desde,
    hasta: j.hasta,
    comentario: j.comentario,
  }));
  const preparado = prepararSinDesborde(
    { libro: "ventas", cabecera, original, vigente, saltos, permitirProvisional: permitir },
    fueraDeRango,
  );
  const filas = new Map(vigente.map((f) => [f.id, f] as const));
  // D12: es excluible la venta del SIRE (no manual, no excluida) que tiene algún error de su propia fila, la misma regla con la
  // que `excluir` decide; así la pantalla no ofrece «Excluir» donde la API respondería 409 `no_excluible`.
  const memo = new Map<string, boolean>();
  const excluible = (filaId: string | null): boolean => {
    if (filaId === null) return false;
    let r = memo.get(filaId);
    if (r === undefined) {
      const f = filas.get(filaId);
      r = f !== undefined && f.estado === "original" && erroresDeFilaVenta(cabecera, f).length > 0;
      memo.set(filaId, r);
    }
    return r;
  };
  const excluidas = await leerExcluidasVentas(tx, e.clienteId, e.periodo);
  return {
    preparado,
    avisosAdaptador: [],
    comprobanteDe: comprobantesDe(original, vigente),
    excluible,
    excluidas: excluidas
      .slice(0, MAX_ITEMS_PREVIO)
      .map((x) => ({ filaId: x.ventaId, comprobante: comprobante(x.serie, x.numero), motivo: x.motivo })),
    excluidasOmitidas: Math.max(0, excluidas.length - MAX_ITEMS_PREVIO),
  };
}

/**
 * Calcula el previo de (cliente, periodo, libro) dentro de la transacción dada. 404 si el cliente no es del alcance. `antes` se
 * llama con el cliente y el estado ANTES de leer las filas: si lanza, el cálculo pesado no se hace (rechazos baratos del `POST`).
 * Orden de `motivo` (el del `POST`): cliente archivado, periodo generado, formato no oficial, prevalidación fallida.
 */
export async function calcularPrevio(
  tx: Tx,
  e: EntradaPrevio,
  antes?: (c: ContextoPrevio) => void | Promise<void>,
): Promise<PrevioCalculado> {
  await exigirCliente(tx, e.clienteId, e.alcance, false);
  const cliente = exigir(await leerClienteDto(tx, e.clienteId));
  const periodoEstado =
    e.libro === "compras" ? await leerEstadoPeriodo(tx, e.clienteId, e.periodo) : await leerEstadoPeriodoVentas(tx, e.clienteId, e.periodo);
  const estado = await respuestaEstado(tx, periodoEstado);
  await antes?.({ archivado: cliente.archivado, estado });

  // Spec 043: la razón social del cliente es la del declarante (campo 2 de los formatos oficiales); la misma cabecera que arma el
  // worker, así la huella coincide y el formato oficial prevalida.
  const cabecera: CabeceraTxt = {
    rucDeclarante: cliente.ruc,
    periodo: e.periodo,
    libro: e.libro,
    ...(cliente.razonSocial === "" ? {} : { razonSocialDeclarante: cliente.razonSocial }),
  };
  const permitir = permiteProvisional(e.nodeEnv);
  let filas: Filas;
  try {
    filas = e.libro === "compras" ? await prepararCompras(tx, e, cabecera, permitir) : await prepararVentas(tx, e, cabecera, permitir);
  } catch (err) {
    // Una suma que no cabe en NUMERIC(14,2) es un error controlado (como en el resumen de 014), nunca un 500. El desborde del
    // impacto en IGV del dominio (EntradaPrevalidacionInvalidaError, D22) lo traduce `prepararSinDesborde`.
    if (err instanceof DineroError) throw fueraDeRango();
    throw err;
  }
  const { preparado } = filas;
  const { resultado } = preparado;
  const formatoNoOficial = !resultado.formato.oficial && !permitir;

  let motivo: PrevioArchivoDto["motivo"] = null;
  if (cliente.archivado) motivo = "cliente_archivado";
  else if (estado.estado === "generado") motivo = "periodo_generado";
  else if (formatoNoOficial) motivo = "formato_no_oficial";
  else if (!resultado.apto) motivo = "prevalidacion_fallida";

  // Solo se corta el DTO: `generar` y el worker arman sus propios avisos, y la huella sale del `canon` (no cambia).
  const avisos = [...preparado.avisos, ...filas.avisosAdaptador];
  const ultima = await ultimaVersion(tx, e.clienteId, e.periodo, e.libro);
  const dto: PrevioArchivoDto = {
    apto: resultado.apto,
    generable: motivo === null,
    motivo,
    errores: resultado.errores.slice(0, MAX_ITEMS_PREVIO).map((x) => aErrorDto(x, filas.excluible(x.filaId), filas.comprobanteDe)),
    erroresOmitidos: Math.max(0, resultado.errores.length - MAX_ITEMS_PREVIO),
    avisos: avisos.slice(0, MAX_ITEMS_PREVIO).map((a) => aAvisoDto(a, filas.comprobanteDe)),
    avisosOmitidos: Math.max(0, avisos.length - MAX_ITEMS_PREVIO),
    resumen: aResumenDto(preparado.resumen),
    excluidas: filas.excluidas,
    excluidasOmitidas: filas.excluidasOmitidas,
    formato: { id: resultado.formato.id, version: resultado.formato.version, oficial: resultado.formato.oficial },
    estado,
    huella: sha256Hex(preparado.canon),
    ultimaVersion: ultima === null ? null : { version: ultima.version, generadoEn: ultima.generadoEn.toISOString() },
    // Spec 032: `enviado` sigue a `generado` sin reabrir; solo `abierto`/`revisado` con una versión cuentan como reapertura.
    reabiertoTrasUltima: ultima !== null && estado.estado !== "generado" && estado.estado !== "enviado",
  };
  return { dto, archivado: cliente.archivado, formatoNoOficial };
}
