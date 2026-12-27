// Cálculo de la versión nueva de cada acción (spec 014, D-4 a D-6, D-15). Entra a `packages/db` como `Transformar`: recibe la
// fila vigente (ya bloqueada, con la versión base comprobada) y devuelve los datos de la versión nueva o un rechazo. Aquí viven
// las llamadas a `domain` (cambiarDestino, aplicarEdicion, aceptarSugerenciaGuardada); un monto o destino que el dominio no
// acepta es `solicitud_invalida`, un defecto de programa se propaga.
import type {
  CompraConXml,
  CompraLeida,
  DatosOficialesDb,
  DatosVersionCompra,
  DetalleCompraLeido,
  EstadoMontos,
  EvaluarCompra,
  HallazgoGuardadoCompra,
  MarcasProveedores,
  MontosCompra,
  ProveedorConocido,
  ResultadoTransformarCompra,
  SenalCorreccion,
  TransformarCompra,
} from "@contapp/db";
import {
  aceptarSugerenciaGuardada,
  altaEnSoles,
  aplicarEdicion,
  cambiarDestino,
  COLUMNAS_COMPRA,
  corregirCompra,
  DineroError,
  monedaDeMontos,
  MontosComprobante,
  montosPorConfirmar,
  type CambiosCorreccion,
  type CambiosMontos,
  type CodigoReglaMotor,
  type ContextoGastos,
  type MontosGuardados,
  type ResultadoCorreccion,
} from "@contapp/domain";
import { MOTIVO_EXCLUSION_MAX, type DatoSugerencia, type DatosOficialesCompraEdicion, type DestinoCompra } from "@contapp/shared";
import { aEvaluable, fechasDe } from "./evaluable.js";
import { procedenciaDeSoles } from "./referencia.js";

/** La fila en el dominio, con `Money` en la moneda en que ESTÁN sus montos (072, R-1), que no es siempre la del comprobante. */
export const montosDeDominio = (c: MontosGuardados & Pick<CompraLeida, "montos">): MontosComprobante =>
  MontosComprobante.desde(monedaDeMontos(c), c.montos);

/** Las 10 columnas y el total como cadenas, la forma de `packages/db`. */
export const montosACadenas = (m: MontosComprobante): MontosCompra => ({ ...m.toJSON().columnas, total: m.total.toString() });

/**
 * Spec 058b (R-5): la fecha y el tipo de cambio corregidos de la versión vigente, como los guarda una versión: `null` si son los del
 * original. Toda versión nueva los lleva; la única acción que los cambia es `transformarCorregir` (y deshacer, en `packages/db`).
 */
const correccionDe = (
  c: Pick<CompraLeida, "fecha" | "fechaOriginal" | "tipoCambio" | "tipoCambioOriginal">,
): Pick<DatosVersionCompra, "fechaCorregida" | "tipoCambioCorregido"> => ({
  fechaCorregida: c.fecha === c.fechaOriginal ? null : c.fecha,
  tipoCambioCorregido: c.tipoCambio === c.tipoCambioOriginal ? null : c.tipoCambio,
});

/**
 * Spec 043: una versión es una foto completa, así que toda acción arrastra los datos para SUNAT (CAR, vencimiento, DAM y documento
 * modificado) de la versión vigente: una versión nueva nunca los pierde. Sin datos, la propiedad no existe (CA-12). Spec 072 (R-3):
 * también arrastra la marca de la moneda de los montos, tal como está (vacía o `PEN`); completarla es cosa de `conMarca`. Spec 058b: y la
 * fecha y el tipo de cambio corregidos.
 */
const arrastrar = (
  actual: CompraLeida,
): Pick<DatosVersionCompra, "monedaMontos" | "fechaCorregida" | "tipoCambioCorregido" | "datosOficiales"> => ({
  monedaMontos: actual.monedaMontos,
  ...correccionDe(actual),
  ...(actual.datosOficiales === undefined ? {} : { datosOficiales: actual.datosOficiales }),
});

/**
 * Mezcla por dato (edición): lo que viene cambia, lo que no viene queda y `null` borra ese dato; `modificado` se reemplaza entero (o
 * `null` lo borra). El resultado vacío es «sin datos» (`undefined`), nunca `{}`.
 */
export function mezclarDatosOficiales(
  actuales: DatosOficialesDb | undefined,
  edicion: DatosOficialesCompraEdicion | undefined,
): DatosOficialesDb | undefined {
  if (edicion === undefined) return actuales;
  const r: DatosOficialesDb = { ...actuales };
  for (const k of ["car", "fechaVencimiento", "damAnio"] as const) {
    const v = edicion[k];
    if (v === null) delete r[k];
    else if (v !== undefined) r[k] = v;
  }
  if (edicion.modificado === null) delete r.modificado;
  else if (edicion.modificado !== undefined) r.modificado = { ...edicion.modificado };
  return Object.keys(r).length === 0 ? undefined : r;
}

/** Un error de dinero del dominio (monto o destino que no vale) es una solicitud inválida, no un 500. */
function conDinero(f: () => ResultadoTransformarCompra): ResultadoTransformarCompra {
  try {
    return f();
  } catch (e) {
    if (e instanceof DineroError) return { rechazo: "solicitud_invalida" };
    throw e;
  }
}

export const transformarClasificar: TransformarCompra = (actual, parametros) =>
  conDinero(() => {
    const { destino } = parametros as { destino: DestinoCompra };
    const { montos } = cambiarDestino(montosDeDominio(actual), destino);
    return { montos: montosACadenas(montos), excluida: actual.excluida, motivo: actual.motivo, clasificada: true, ...arrastrar(actual) };
  });

export const transformarEditar: TransformarCompra = (actual, parametros) =>
  conDinero(() => {
    // Spec 043: `cambios` son las columnas de monto; `datosOficiales` (mezcla por dato) va aparte y no pasa por el dominio de montos.
    const { cambios, datosOficiales } = parametros as { cambios: CambiosMontos; datosOficiales?: DatosOficialesCompraEdicion };
    const datos = mezclarDatosOficiales(actual.datosOficiales, datosOficiales);
    // 053 (R-3): el documento modificado que vale es el de la versión que se está escribiendo.
    const antes = montosDeDominio(actual);
    const { montos } = aplicarEdicion(antes, cambios, fechasDe({ ...actual, datosOficiales: datos }), actual);
    const editaMontos = COLUMNAS_COMPRA.some((k) => !montos.obtener(k).igual(antes.obtener(k)));
    return {
      // El total se rehace al editar columnas (014, D-5); con solo datos para SUNAT, los montos quedan tal cual (H-058b-2).
      montos: Object.keys(cambios).length === 0 ? actual.montos : montosACadenas(montos),
      excluida: actual.excluida,
      motivo: actual.motivo,
      clasificada: actual.clasificada,
      // 072 (R-3): cambiar un monto de una fila en soles la confirma en soles, aunque estuviera por revisar; una agregada por confirmar
      // sigue en dólares y sin marca. Editar solo datos para SUNAT no dice nada de los montos.
      monedaMontos: editaMontos && monedaDeMontos(actual) === "PEN" ? "PEN" : actual.monedaMontos,
      ...correccionDe(actual),
      ...(datos === undefined ? {} : { datosOficiales: datos }),
    };
  });

export const transformarExcluir: TransformarCompra = (actual, parametros) => {
  const { motivo } = parametros as { motivo?: string };
  return { montos: actual.montos, excluida: true, motivo: motivo ?? null, clasificada: actual.clasificada, ...arrastrar(actual) };
};

export const transformarRestaurar: TransformarCompra = (actual) =>
  actual.excluida
    ? { montos: actual.montos, excluida: false, motivo: null, clasificada: actual.clasificada, ...arrastrar(actual) }
    : { rechazo: "no_excluida" };

/** Lo que daría corregir la fecha o el TC de la fila (058b, R-7 a R-9): el mismo cálculo para guardar y para la vista. No escribe. */
export const calcularCorreccion = (
  d: Pick<DetalleCompraLeido, "compra" | "estadoMontos" | "versiones">,
  cambios: CambiosCorreccion,
): ResultadoCorreccion =>
  corregirCompra({ ...d.compra, estadoMontos: d.estadoMontos, ...procedenciaDeSoles(d) }, cambios);

/**
 * Corregir la fecha o el tipo de cambio (058b). `leerFila` se llama desde la transformación, con la fila ya bloqueada: el estado de los montos
 * y la procedencia de los soles no pueden cambiar entre la lectura y la escritura. Es la única acción que cambia los datos corregidos; el dominio
 * rechaza un TC en una compra en soles (la BD no lo impide).
 */
export const transformarCorregir =
  (leerFila: () => Promise<DetalleCompraLeido>): TransformarCompra =>
  async (actual, parametros) => {
    const r = calcularCorreccion(await leerFila(), parametros as CambiosCorreccion);
    if (!r.ok) return { rechazo: r.rechazo };
    return {
      montos: montosACadenas(r.montos),
      excluida: actual.excluida,
      motivo: actual.motivo,
      clasificada: actual.clasificada,
      ...arrastrar(actual),
      monedaMontos: r.monedaMontos,
      ...correccionDe({ ...actual, fecha: r.fecha, tipoCambio: r.tipoCambio }),
    };
  };

/** 072: los montos ya constan en soles; ni «Convertir a soles» ni «Ya están en soles» tienen nada que hacer. */
const YA_CONFIRMADOS: ResultadoTransformarCompra = { rechazo: "montos_ya_confirmados" };

/** La misma fila, ahora con la marca `PEN` y estos montos. */
const marcarEnSoles = (actual: CompraConXml, montos: MontosCompra): ResultadoTransformarCompra => ({
  montos,
  excluida: actual.excluida,
  motivo: actual.motivo,
  clasificada: actual.clasificada,
  ...arrastrar(actual),
  monedaMontos: "PEN",
});

/** «Convertir a soles» (072, P-2): solo una agregada por confirmar; con el tipo de cambio de la compra, nunca uno de la petición. */
export const transformarConvertirASoles: TransformarCompra = (actual) =>
  montosPorConfirmar(actual)
    ? conDinero(() => marcarEnSoles(actual, montosACadenas(altaEnSoles(montosDeDominio(actual), actual))))
    : YA_CONFIRMADOS;

/**
 * «Ya están en soles» (072): los montos no cambian. Vale para una agregada por confirmar y para una fila del SIRE por revisar.
 * La que no sale en el mapa ya está en soles.
 */
export const transformarYaEnSoles =
  (cargarEstados: CargarEstadosMontos): TransformarCompra =>
  async (actual) =>
    (await cargarEstados()).has(actual.id) ? marcarEnSoles(actual, actual.montos) : YA_CONFIRMADOS;

/** 058 (R-4): por qué queda excluida al aceptar R-GP. Una sugerencia antigua puede no traer la palabra. */
function motivoGastoPersonal(sugerencia: unknown): string {
  const palabra = (sugerencia as { palabra?: unknown } | null)?.palabra;
  const base = "Gasto personal (R-GP)";
  if (typeof palabra !== "string" || palabra === "") return base;
  // El corte no deja medio carácter de dos unidades (la BD lo rechazaría).
  return `${base}: ${palabra}`.slice(0, MOTIVO_EXCLUSION_MAX).replace(/[\ud800-\udbff]$/, "");
}

/** Los estados (072, R-7) de las filas de la petición que no constan en soles. */
export type CargarEstadosMontos = () => Promise<ReadonlyMap<string, Exclude<EstadoMontos, "en_soles">>>;

/**
 * Lee los estados a lo sumo UNA vez por petición y solo si alguna fila los necesita. Se piden desde la transformación, que corre cuando
 * `packages/db` ya bloqueó las filas: no pueden cambiar entre la lectura y la escritura.
 */
export function estadosUnaVez(cargar: CargarEstadosMontos): CargarEstadosMontos {
  let estados: ReturnType<CargarEstadosMontos> | null = null;
  return () => (estados ??= cargar());
}

/**
 * La marca de la versión nueva (072, R-3), en un solo lugar para TODA acción que crea versión. Una fila del SIRE en dólares con tipo de
 * cambio y sin marca (anterior a la 072) tiene sus montos en soles: la versión nueva lo hace constar con `PEN`, para que la acción (p.
 * ej. aceptar R-RED, que cambia el total) no la mande a «por revisar». Si ya estaba por revisar sigue sin marca: solo la sacan editar
 * sus montos o «Ya están en soles», que ponen `PEN` ellas mismas. Una agregada por confirmar no cambia.
 */
export const conMarca =
  (transformar: TransformarCompra, cargarEstados: CargarEstadosMontos): TransformarCompra =>
  async (actual, parametros) => {
    const r = await transformar(actual, parametros);
    if ("rechazo" in r || r.monedaMontos !== null) return r;
    if (actual.moneda !== "USD" || monedaDeMontos(actual) !== "PEN") return r;
    return (await cargarEstados()).has(actual.id) ? r : { ...r, monedaMontos: "PEN" };
  };

export interface ContextoSugerencia {
  /** Los hallazgos vigentes de las filas de la petición; se piden UNA vez, cuando las filas ya están bloqueadas. */
  cargarHallazgos: () => Promise<Map<string, HallazgoGuardadoCompra[]>>;
  conocidos: ProveedorConocido[];
  /**
   * Las reglas con el entorno ACTUAL de la petición (bandera P-4 incluida): con XML, aceptar re-evalúa con ellas (H-016-10). Sin
   * ellas, una fila con XML no se acepta (`revisar_de_nuevo`): no hay con qué contrastar.
   */
  evaluar?: EvaluarCompra;
  /**
   * La bandera P-4 de ese mismo entorno: el XML vigente de la fila (`aEvaluable`) entra en la re-evaluación de aceptar con
   * confirmación (R-GP exige XML) bajo la misma regla que en la evaluación. Por defecto, apagada.
   */
  xmlSimuladoEnReglas?: boolean;
  /**
   * Las reglas que el estudio apagó (021, H-T25-1), del mismo entorno: lo guardado de una regla apagada no se acepta, con o sin XML
   * (`revisar_de_nuevo`); sin XML `sigueVigente` no contrasta, así que la re-evaluación de aceptar tiene que saberlo. Por defecto, ninguna.
   */
  reglasApagadas?: readonly CodigoReglaMotor[];
  /**
   * El contexto de la R-GP completa (027, D-5) del mismo entorno: aceptar R-GP re-evalúa con él (con otro diccionario, umbral, categorías,
   * CIIU o historial el resultado difiere y la sugerencia es obsoleta: `revisar_de_nuevo`). Sin él, la R-GP de 011.
   */
  gastos?: ContextoGastos;
  /**
   * Las marcas del catálogo global (033, D-6) del mismo entorno: aceptar re-evalúa con ellas; lo guardado por una marca que ya no rige
   * (R-ISC con IGV ≠ 0, R-ICB) es `revisar_de_nuevo`. Por defecto, ninguna.
   */
  marcas?: MarcasProveedores;
  /**
   * 033 (D-7): se llama, ya aceptada la sugerencia y dentro de la misma transacción, con la compra y la señal cuando la regla es R-ISC o
   * R-ICB y la sugerencia es un `mover`. Quien llama confirma con `confirmarCorreccion` (la BD decide si aporta: RUC 20 y aporte encendido).
   */
  alAceptarMover?: (compraId: string, senal: SenalCorreccion) => Promise<void>;
  enMasa: boolean;
  regla: string;
  confirmar: boolean;
  dato: DatoSugerencia | undefined;
  /** Se llama con el dato que pidió un `requiere_dato` (la regla de `packages/db` no lo lleva en el error). */
  alPedirDato?: (dato: "gravado" | "destino") => void;
}

/** JSON canónico (claves ordenadas): compara lo guardado en jsonb (que reordena las claves) con lo que da `evaluar`. */
function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

const firma = (h: { sugerencia: unknown; lecturas: unknown; requiereConfirmacion: boolean }): string =>
  canonico({ sugerencia: h.sugerencia ?? null, lecturas: h.lecturas ?? {}, requiereConfirmacion: h.requiereConfirmacion });

/**
 * H-016-10 y H-016-11: con un XML en el comprobante, lo que la lupa mostró (el hallazgo guardado) tiene que ser lo que dan HOY
 * las reglas con el XML vigente (leído tras el bloqueo) y la bandera P-4 actual. Si el XML vigente cambió o la bandera cambió
 * desde la evaluación, el resultado difiere y no se aplica. Sin XML (ni antes ni ahora: un XML guardado no se borra) el entorno
 * de 016 no cambió y basta el contraste de 014. Excepción (025, D-9): R-STD se respalda en el perfil del cliente, no en el XML, y el
 * perfil se lee al evaluar; por eso se contrasta SIEMPRE con la evaluación actual, tenga o no XML (un perfil cambiado desde que se
 * guardó el hallazgo da `revisar_de_nuevo`).
 */
async function sigueVigente(
  actual: CompraConXml,
  guardado: HallazgoGuardadoCompra,
  evaluar: EvaluarCompra | undefined,
): Promise<boolean> {
  if (actual.xml === null && guardado.regla !== "R-STD") return true;
  if (evaluar === undefined) return false;
  const hoy = ((await evaluar(actual)) ?? []).find((h) => h.regla === guardado.regla);
  return hoy !== undefined && firma(hoy) === firma(guardado);
}

/** 033 (D-7): una corrección que mueve un monto por R-ISC o R-ICB: la señal que el estudio confirma al aceptarla. */
const esMoverDeCatalogo = (h: HallazgoGuardadoCompra): boolean =>
  (h.regla === "R-ISC" || h.regla === "R-ICB") && (h.sugerencia as { tipo?: unknown } | null)?.tipo === "mover";

/**
 * Aceptar la sugerencia GUARDADA de la versión base (D-4, DU-22). Los hallazgos se leen cuando `packages/db` ya bloqueó las
 * filas (la transformación se llama después del bloqueo), así que no pueden cambiar entre la lectura y la escritura. Con XML, la
 * sugerencia además se contrasta con una evaluación nueva en el entorno actual (`sigueVigente`): si difiere, `revisar_de_nuevo`.
 */
export function transformarSugerencia(ctx: ContextoSugerencia): TransformarCompra {
  let hallazgos: Map<string, HallazgoGuardadoCompra[]> | null = null;
  return async (actual) => {
    hallazgos ??= await ctx.cargarHallazgos();
    const guardado = hallazgos.get(actual.id)?.find((h) => h.regla === ctx.regla);
    const r = aceptarSugerenciaGuardada({
      compra: aEvaluable(actual),
      hallazgo: guardado,
      proveedoresConocidos: ctx.conocidos,
      confirmar: ctx.confirmar,
      dato: ctx.dato,
      enMasa: ctx.enMasa,
      xmlSimuladoEnReglas: ctx.xmlSimuladoEnReglas === true,
      ...(ctx.reglasApagadas === undefined ? {} : { reglasApagadas: ctx.reglasApagadas }),
      ...(ctx.gastos === undefined ? {} : { gastos: ctx.gastos }),
      ...(ctx.marcas === undefined ? {} : { proveedoresIsc: ctx.marcas.proveedoresIsc, proveedoresIcbper: ctx.marcas.proveedoresIcbper }),
    });
    if (!r.ok) {
      if (r.rechazo === "requiere_dato" && r.dato !== undefined) ctx.alPedirDato?.(r.dato);
      return { rechazo: r.rechazo };
    }
    if (guardado === undefined || !(await sigueVigente(actual, guardado, ctx.evaluar))) return { rechazo: "revisar_de_nuevo" };
    if (ctx.alAceptarMover !== undefined && esMoverDeCatalogo(guardado)) await ctx.alAceptarMover(actual.id, guardado.regla as SenalCorreccion);
    return {
      montos: r.montos,
      excluida: r.excluir ? true : actual.excluida,
      motivo: r.excluir ? motivoGastoPersonal(guardado.sugerencia) : actual.motivo,
      clasificada: actual.clasificada || r.clasifica,
      ...arrastrar(actual),
    };
  };
}
