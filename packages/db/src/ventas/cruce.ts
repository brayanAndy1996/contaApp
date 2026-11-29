// Repositorio del cruce de ventas con los emitidos en SOL (spec 035, D-3, D-4; CA-4, CA-7, CA-8). SQL estático y parametrizado en la
// `tx` de withTenant: el worker escribe solo por `venta_cruce_registrar` (0089); el backend lee con la RLS del estudio. Montos y tipo
// de cambio como cadenas (NUMERIC -> text), nunca `number`. Todo error de `pg` sale como VentasRepoError (solo el SQLSTATE).
import { consultar, VentasRepoError, type Fila, type TxConsulta } from "./errores";

/** Tope de emitidos por cruce (D-3): la función de 0089 rechaza más con 22023. */
export const TOPE_EMITIDOS_CRUCE = 20_000;

/** Un comprobante emitido tal como lo dio SOL. Montos con el signo del SIRE (la 07 en negativo); `null` = SOL no lo da. */
export interface EmitidoNuevo {
  tipo: string;
  serie: string;
  numero: string;
  /** `claveNormalizada` del dominio; la calcula el worker y la BD no la recalcula. */
  clave: string;
  /** AAAA-MM-DD. */
  fechaEmision: string;
  tipoDocReceptor: string | null;
  docReceptor: string;
  nombreReceptor: string | null;
  moneda: "PEN" | "USD";
  /** Hasta 3 decimales. */
  tipoCambio: string | null;
  baseGravada: string | null;
  igv: string | null;
  exonerada: string | null;
  inafecta: string | null;
  isc: string | null;
  icbper: string | null;
  otros: string | null;
  total: string;
  estado: "vigente" | "anulado";
  fuente: "portal" | "sistema_propio";
}

export interface RegistrarCruceEntrada {
  clienteId: string;
  periodo: string;
  trabajoId: string | null;
  emitidos: EmitidoNuevo[];
}

export interface CruceLeido {
  id: string;
  periodo: string;
  trabajoId: string | null;
  ejecutadoEn: Date;
  emitidos: number;
  vigentes: number;
  anulados: number;
  filas: EmitidoNuevo[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Montos y tipo de cambio: cadena o null (el total, solo cadena). Un `number` nunca llega a la BD. */
const DECIMALES_OPCIONALES = [
  "tipoCambio",
  "baseGravada",
  "igv",
  "exonerada",
  "inafecta",
  "isc",
  "icbper",
  "otros",
] as const satisfies readonly (keyof EmitidoNuevo)[];

const SQL_REGISTRAR =
  "select public.venta_cruce_registrar($1::uuid, $2::bpchar, $3::uuid, $4::jsonb) as id";

const SQL_ULTIMO = `select c.id, c.periodo::text as periodo, c.trabajo_id, c.ejecutado_en, c.emitidos, c.vigentes, c.anulados
  from venta_cruce c where c.cliente_id = $1::uuid and c.periodo = $2::bpchar
  order by c.ejecutado_en desc, c.id desc limit 1`;

const SQL_FILAS = `select e.tipo, e.serie, e.numero, e.clave, to_char(e.fecha_emision, 'YYYY-MM-DD') as fecha_emision,
    e.tipo_doc_receptor, e.doc_receptor, e.nombre_receptor, e.moneda, e.tipo_cambio::text as tipo_cambio,
    e.base_gravada::text as base_gravada, e.igv::text as igv, e.exonerada::text as exonerada, e.inafecta::text as inafecta,
    e.isc::text as isc, e.icbper::text as icbper, e.otros::text as otros, e.total::text as total, e.estado, e.fuente
  from venta_cruce_emitido e where e.cruce_id = $1::uuid order by e.id`;

const SQL_AUDITAR_SOLICITUD = "select public.venta_cruce_auditar_solicitud($1::uuid, $2::bpchar)";

const invalido = (): VentasRepoError => new VentasRepoError("22023");

const esDecimalOpcional = (v: unknown): boolean => v === null || typeof v === "string";

/** El emitido en snake_case, con EXACTAMENTE las claves que espera `venta_cruce_registrar`. */
function aJson(e: EmitidoNuevo): Record<string, string | null> {
  if (typeof e !== "object" || e === null) throw invalido();
  if (typeof e.total !== "string") throw invalido();
  for (const k of DECIMALES_OPCIONALES) if (!esDecimalOpcional(e[k])) throw invalido();
  return {
    tipo: e.tipo,
    serie: e.serie,
    numero: e.numero,
    clave: e.clave,
    fecha_emision: e.fechaEmision,
    tipo_doc_receptor: e.tipoDocReceptor,
    doc_receptor: e.docReceptor,
    nombre_receptor: e.nombreReceptor,
    moneda: e.moneda,
    tipo_cambio: e.tipoCambio,
    base_gravada: e.baseGravada,
    igv: e.igv,
    exonerada: e.exonerada,
    inafecta: e.inafecta,
    isc: e.isc,
    icbper: e.icbper,
    otros: e.otros,
    total: e.total,
    estado: e.estado,
    fuente: e.fuente,
  };
}

const aEmitido = (f: Fila): EmitidoNuevo => ({
  tipo: f.tipo,
  serie: f.serie,
  numero: f.numero,
  clave: f.clave,
  fechaEmision: f.fecha_emision,
  tipoDocReceptor: f.tipo_doc_receptor,
  docReceptor: f.doc_receptor,
  nombreReceptor: f.nombre_receptor,
  moneda: f.moneda,
  tipoCambio: f.tipo_cambio,
  baseGravada: f.base_gravada,
  igv: f.igv,
  exonerada: f.exonerada,
  inafecta: f.inafecta,
  isc: f.isc,
  icbper: f.icbper,
  otros: f.otros,
  total: f.total,
  estado: f.estado,
  fuente: f.fuente,
});

/**
 * Registra un cruce (worker): una sola llamada a `venta_cruce_registrar` con la lista como JSON. Devuelve el id del encabezado nuevo
 * (repetir crea otro). 22023 sin ir a la BD si `emitidos` no es arreglo, supera el tope o trae un monto que no es cadena ni null.
 */
export async function registrarCruce(tx: TxConsulta, entrada: RegistrarCruceEntrada): Promise<string> {
  const { emitidos } = entrada;
  if (!Array.isArray(emitidos) || emitidos.length > TOPE_EMITIDOS_CRUCE) throw invalido();
  const json = JSON.stringify(emitidos.map(aJson));
  const r = await consultar(tx, SQL_REGISTRAR, [entrada.clienteId, entrada.periodo, entrada.trabajoId, json]);
  const id = r.rows[0]?.id;
  if (typeof id !== "string") throw new VentasRepoError("desconocido");
  return id;
}

/**
 * Audita la solicitud del cruce (backend): una llamada a `venta_cruce_auditar_solicitud` en la `tx` de quien encola, así la fila
 * `ventas.cruce_solicitado` es atómica con el encolado. 42501 / P0002 / 22023 de la función salen como VentasRepoError.
 */
export async function auditarSolicitudCruce(
  tx: TxConsulta,
  entrada: { clienteId: string; periodo: string },
): Promise<void> {
  await consultar(tx, SQL_AUDITAR_SOLICITUD, [entrada.clienteId, entrada.periodo]);
}

/** El cruce más reciente del cliente y periodo con todas sus filas (backend); `null` si no hay o no se ve. Solo lectura. */
export async function leerUltimoCruce(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
): Promise<CruceLeido | null> {
  if (!UUID.test(clienteId)) return null;
  const c = (await consultar(tx, SQL_ULTIMO, [clienteId, periodo])).rows[0];
  if (c === undefined) return null;
  const filas = (await consultar(tx, SQL_FILAS, [c.id])).rows.map(aEmitido);
  return {
    id: c.id,
    periodo: c.periodo,
    trabajoId: c.trabajo_id ?? null,
    ejecutadoEn: c.ejecutado_en,
    emitidos: c.emitidos,
    vigentes: c.vigentes,
    anulados: c.anulados,
    filas,
  };
}
