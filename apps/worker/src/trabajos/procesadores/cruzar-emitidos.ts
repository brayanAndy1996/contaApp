// Procesador `sol.ventas.cruzar` (spec 035, plan «Worker»; D-3, D-9; CA-4, CA-8). Lee de SOL los comprobantes EMITIDOS de un periodo y
// guarda la foto en `venta_cruce` / `venta_cruce_emitido` con la función acotada `venta_cruce_registrar` (0089); nunca toca `venta`.
//  (0) Parámetros `{periodo}` (estrictos, del catálogo de la cola): inválidos -> `ErrorDatos` sin descifrar ni tocar SOL.
//  (1) `withTenant` corto: ubica la credencial SOL del cliente (sin credencial -> `ErrorCredencial`, sin descifrar).
//  (2) Descifrado auditado, UNA vez por trabajo (003).
//  (3) UNA llamada al puerto `SolEmitidos`, SIN transacción abierta (008 D6). Todo error del puerto sale tal cual y sin escribir: el
//      ejecutor (008) lo clasifica como en 023 (credencial -> `credencial_invalida` sin reintento; transitorio reintenta; portal).
//  (4) Todo o nada: la respuesta debe ser una lista de a lo más 20 000 filas y cada fila legible (montos y tipo de cambio como cadenas
//      decimales o null, total obligatorio). Una fila ilegible o el exceso es `ErrorDatos` sin escribir y SIN copiar lo recibido.
//  (5) UNA transacción con una sola llamada a `registrarCruce`, sin SAVEPOINT. `22023` (la función rechazó las filas, determinista)
//      es `ErrorDatos`; el resto de los SQLSTATE sale tal cual para que 008 lo clasifique.
// `resultado` = {emitidos, vigentes, anulados}: solo conteos enteros (D-9). Nada de RUC, documentos, nombres ni montos en errores.
import {
  registrarCruce,
  TOPE_EMITIDOS_CRUCE,
  VentasRepoError,
  type ContappDb,
  type EmitidoNuevo,
} from "@contapp/db";
import { claveNormalizada, Money } from "@contapp/domain";
import { SOL_VENTAS_CRUZAR } from "@contapp/queue";
import { ErrorDatos, type SolEmitidos } from "@contapp/sunat";
import { z } from "zod";
import type { ServicioCredenciales } from "../../credenciales/descifrar-credencial.js";
import type { Procesador } from "../ejecutor.js";
import {
  descifrarCredencialSol,
  ubicarCredencialSol,
} from "./credencial-sol.js";

export interface DepsCruzarEmitidos {
  db: Pick<ContappDb, "withTenant">;
  servicio: ServicioCredenciales;
  solEmitidos: SolEmitidos;
}

export interface ResultadoCruzarEmitidos {
  emitidos: number;
  vigentes: number;
  anulados: number;
}

/** `ErrorDatos` con un `detalle` literal (nunca datos de la respuesta de SOL). */
export class ErrorDatosCruce extends ErrorDatos {
  constructor(readonly detalle: "cruce_demasiado_grande") {
    super();
  }
}

/** SQLSTATE de «valor de parámetro inválido»: la función acotada rechazó las filas (determinista, no se reintenta). */
const FILAS_INVALIDAS = "22023";

const TEXTO = z.string().min(1);
/** Monto con la gramática de `Money` (hasta 2 decimales, rango NUMERIC(14,2)); null = SOL no lo da. */
const montoObligatorio = z.string().refine((v) => {
  try {
    Money.desde(v, "PEN");
    return true;
  } catch {
    return false;
  }
});
const monto = montoObligatorio.nullable();
const TIPO_CAMBIO = z
  .string()
  .regex(/^[0-9]{1,4}(\.[0-9]{1,3})?$/)
  .nullable();
const FECHA = z.string().refine((v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const f = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === v;
});

const FILA = z.object({
  tipo: TEXTO,
  serie: TEXTO,
  numero: TEXTO,
  fechaEmision: FECHA,
  tipoDocReceptor: z.string().nullable(),
  docReceptor: z.string(),
  nombreReceptor: z.string().nullable(),
  moneda: z.enum(["PEN", "USD"]),
  tipoCambio: TIPO_CAMBIO,
  baseGravada: monto,
  igv: monto,
  exonerada: monto,
  inafecta: monto,
  isc: monto,
  icbper: monto,
  otros: monto,
  total: montoObligatorio,
  estado: z.enum(["vigente", "anulado"]),
  fuente: z.enum(["portal", "sistema_propio"]),
});

export function cruzarEmitidosSol(d: DepsCruzarEmitidos): Procesador {
  return async ({ trabajo: t }) => {
    const params = SOL_VENTAS_CRUZAR.parametros.safeParse(t.parametros);
    if (!params.success) throw new ErrorDatos(); // sin repetir lo recibido
    const { periodo } = params.data;
    const ctx = { tenantId: t.tenantId, trabajoId: t.id };

    // (1) Credencial del cliente; (2) descifrado una sola vez.
    const credencialId = await d.db.withTenant(ctx, (tx) =>
      ubicarCredencialSol(tx, t.clienteId),
    );
    const cred = await descifrarCredencialSol(d, t, credencialId);

    // (3) Una lectura de SOL, sin transacción abierta.
    const recibidos: unknown = await d.solEmitidos.listarComprobantesEmitidos(
      cred,
      { periodo },
    );

    // (4) Todo o nada.
    if (!Array.isArray(recibidos)) throw new ErrorDatos();
    if (recibidos.length > TOPE_EMITIDOS_CRUCE)
      throw new ErrorDatosCruce("cruce_demasiado_grande");
    const emitidos: EmitidoNuevo[] = [];
    for (const crudo of recibidos) {
      const fila = FILA.safeParse(crudo);
      if (!fila.success) throw new ErrorDatos(); // sin copiar ni el mensaje de zod ni la fila
      const f = fila.data;
      emitidos.push({ ...f, clave: claveNormalizada(f.tipo, f.serie, f.numero) });
    }

    // (5) Una transacción, una escritura.
    try {
      await d.db.withTenant(ctx, (tx) =>
        registrarCruce(tx, {
          clienteId: t.clienteId,
          periodo,
          trabajoId: t.id,
          emitidos,
        }),
      );
    } catch (e) {
      if (e instanceof VentasRepoError && e.codigo === FILAS_INVALIDAS)
        throw new ErrorDatos();
      throw e;
    }
    const anulados = emitidos.filter((x) => x.estado === "anulado").length;
    const r: ResultadoCruzarEmitidos = {
      emitidos: emitidos.length,
      vigentes: emitidos.length - anulados,
      anulados,
    };
    return r;
  };
}
