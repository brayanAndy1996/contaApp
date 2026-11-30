// Purga diaria de clientes y retención de auditoría (spec 037, D-3, D-4, D-8; CA-8, CA-11), rol contapp_worker con la `tx` de
// withTenant: el estudio es app.tenant_id. Solo llama a las funciones acotadas de 0095 (o lee `cliente_eliminacion`) y traduce
// resultado y errores. El plazo y el corte de 5 años van en SQL (now()), nunca por parámetro.
import { AccesoRepoError, type TxConsulta } from "../acceso/errores";

export const ESTADOS_PURGA = ["purgada", "esperando", "ya_purgada", "cancelada", "no_vencida"] as const;
export type EstadoPurga = (typeof ESTADOS_PURGA)[number];

export interface ResultadoPurga {
  estado: EstadoPurga;
  /** Filas borradas por tabla de purga. */
  conteos: Record<string, number>;
}

export interface EliminacionPendiente {
  clienteId: string;
  /** `purga`: vencida sin purgar; `archivos`: purgada con el storage pendiente. */
  pendiente: "purga" | "archivos";
}

type Fila = Record<string, unknown>;

async function consultar(tx: TxConsulta, texto: string, valores: unknown[]): Promise<Fila[]> {
  try {
    return (await tx.query(texto, valores)).rows as Fila[];
  } catch (e) {
    throw AccesoRepoError.desde(e);
  }
}

const esEstado = (v: unknown): v is EstadoPurga =>
  typeof v === "string" && (ESTADOS_PURGA as readonly string[]).includes(v);

function aNumero(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

const SQL_PURGAR = "select cliente_eliminacion_purgar($1::uuid) as r";
const SQL_ARCHIVOS = "select cliente_eliminacion_archivos_purgados($1::uuid)";
const SQL_RETENCION = "select auditoria_retencion_purgar() as r";
const SQL_PENDIENTES = `select e.cliente_id, case when e.purgada_en is null then 'purga' else 'archivos' end as pendiente
  from cliente_eliminacion e
 where e.cancelada_en is null
   and ((e.purgada_en is null and e.purga_en <= now()) or (e.purgada_en is not null and e.archivos_purgados_en is null))
 order by e.purga_en, e.id`;
// Barrido de seguridad (D-9, CA-13): purgadas con el storage ya marcado hace menos de 30 días. El corte va en el texto (now()), sin
// parámetros; el estudio lo acota la RLS de app.tenant_id.
const SQL_BARRIDOS = `select e.cliente_id
  from cliente_eliminacion e
 where e.cancelada_en is null
   and e.purgada_en is not null
   and e.archivos_purgados_en is not null
   and e.purgada_en > now() - interval '30 days'
 order by e.purgada_en, e.id`;

/** Purga el cliente si su eliminación venció. Un estado fuera del contrato falla cerrado. */
export async function purgarCliente(tx: TxConsulta, clienteId: string): Promise<ResultadoPurga> {
  const r = (await consultar(tx, SQL_PURGAR, [clienteId]))[0]?.r as { estado?: unknown; conteos?: unknown } | null | undefined;
  if (r === null || typeof r !== "object" || !esEstado(r.estado)) {
    throw new Error("cliente_eliminacion_purgar: respuesta fuera del contrato");
  }
  const conteos: Record<string, number> = {};
  if (r.conteos !== null && typeof r.conteos === "object") {
    for (const [tabla, v] of Object.entries(r.conteos as Record<string, unknown>)) {
      const n = aNumero(v);
      if (n !== undefined) conteos[tabla] = n;
    }
  }
  return { estado: r.estado, conteos };
}

/** Marca el storage del cliente como purgado (una sola vez y solo tras la purga de la BD). */
export async function marcarArchivosPurgados(tx: TxConsulta, clienteId: string): Promise<void> {
  await consultar(tx, SQL_ARCHIVOS, [clienteId]);
}

/** Borra la auditoría y los descifrados de más de 5 años del estudio. */
export async function retenerAuditoria(tx: TxConsulta): Promise<{ auditoria: number; descifrado: number }> {
  const r = (await consultar(tx, SQL_RETENCION, []))[0]?.r as { auditoria?: unknown; descifrado?: unknown } | null | undefined;
  return { auditoria: aNumero(r?.auditoria) ?? 0, descifrado: aNumero(r?.descifrado) ?? 0 };
}

/** Lo que el trabajo diario debe procesar en el estudio: vencidas sin purgar y purgadas con el storage pendiente. */
export async function eliminacionesPendientes(tx: TxConsulta): Promise<EliminacionPendiente[]> {
  return (await consultar(tx, SQL_PENDIENTES, [])).map((f) => ({
    clienteId: f.cliente_id as string,
    pendiente: f.pendiente === "archivos" ? "archivos" : "purga",
  }));
}

/** Clientes del estudio purgados hace menos de 30 días con el storage ya marcado: el trabajo diario vuelve a barrer sus prefijos. */
export async function barridosPendientes(tx: TxConsulta): Promise<Array<{ clienteId: string }>> {
  return (await consultar(tx, SQL_BARRIDOS, [])).map((f) => ({ clienteId: f.cliente_id as string }));
}
