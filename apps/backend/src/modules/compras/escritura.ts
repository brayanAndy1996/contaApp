// Piezas comunes de las escrituras de compras (spec 014, D-2, D-4, D-9, D-11). Las llamadas a `domain` (reglas, estado del
// periodo) se hacen aquí y entran a `packages/db` como funciones inyectadas: `packages/db` no depende de `domain`.
import {
  ComprasReglaError,
  leerClienteDto,
  leerEstadoPeriodo,
  leerMarcasProveedores,
  leerProveedoresConocidos,
  leerProveedoresConRegla,
  leerReglasMotor,
  type Alcance,
  type EvaluarCompra,
  type MarcasProveedores,
  type ProveedorConocido,
  type ProveedorDoc,
  type Tx,
} from "@contapp/db";
import {
  crearEvaluarCompras,
  cumpleModoEstandar,
  DineroError,
  type CodigoReglaMotor,
  type ContextoGastos,
  type PerfilCliente,
} from "@contapp/domain";
import { AccesoError } from "../acceso/errores.js";
import { contextoGastos, proveedoresDelPeriodo, proveedoresValidos } from "../gastos/contexto.js";
import { aEvaluable } from "./evaluable.js";
import { ComprasError, type CodigoCompras } from "./errores.js";
import { escrituraEnPeriodo, exigirCliente } from "./apoyo.js";

/**
 * Cliente del alcance (404 / 409 archivado) y estado del periodo (D-9) con el permiso de la sesión: `revisado` solo con
 * `sire.aprobar_generar` (403 `periodo_revisado`), `generado` nadie (409 `periodo_generado`). El estado se comprueba ANTES que la
 * versión base y que cualquier precondición de la acción. Con `crear`, la fila de `compra_periodo` se crea si falta y se lee
 * `FOR SHARE` (el primer bloqueo del orden de la sección «BD» del plan); sin él solo se lee y no se escribe nada (calcular).
 */
export async function exigirEscritura(
  tx: Tx,
  alcance: Alcance,
  permisos: ReadonlySet<string>,
  clienteId: string,
  periodo: string,
  o: { crear: boolean; archivado: boolean },
): Promise<void> {
  await exigirCliente(tx, clienteId, alcance, o.archivado);
  const { estado } = await leerEstadoPeriodo(tx, clienteId, periodo, o.crear ? { compartido: true } : {});
  const escritura = escrituraEnPeriodo(estado, [...permisos]);
  if (!escritura.ok) throw new ComprasError(escritura.codigo);
}

/** El entorno de reglas de la petición: el historial de proveedores del cliente en otros periodos y la evaluación de una fila. */
export interface EntornoReglas {
  readonly conocidos: ProveedorConocido[];
  readonly evaluar: EvaluarCompra;
  /** La bandera P-4 con que evalúa `evaluar`: aceptar la usa para re-evaluar con el mismo XML (021, defecto de 014/016). */
  readonly xmlSimuladoEnReglas: boolean;
  /** Las reglas que el estudio apagó, las mismas con que evalúa `evaluar`: aceptar no aplica lo guardado de una apagada (021, H-T25-1). */
  readonly reglasApagadas: readonly CodigoReglaMotor[];
  /**
   * 027 (D-5): el contexto de la R-GP completa (diccionario del estudio, umbral, categorías del cliente, CIIU de la caché e historial),
   * el mismo con que evalúa `evaluar` y con que aceptar re-evalúa. `undefined` si el estudio apagó R-GP (no se evalúa ni se lee nada).
   */
  readonly gastos: ContextoGastos | undefined;
  /**
   * 033 (D-6): las marcas vigentes del catálogo global (`activa`) de los proveedores RUC 20 de la petición, leídas dentro de `withTenant()`.
   * Son las mismas con que evalúa `evaluar` y con que aceptar re-evalúa: lo guardado con una marca que ya no rige es `revisar_de_nuevo`.
   */
  readonly marcas: MarcasProveedores;
}

/** 033 (D-6): las marcas del catálogo de los RUC 20 de `proveedores` (por omisión, los del periodo); una sola consulta. */
async function marcasDe(
  tx: Tx,
  clienteId: string,
  periodo: string,
  proveedores: readonly ProveedorDoc[] | undefined,
): Promise<MarcasProveedores> {
  const lista = proveedores === undefined ? await proveedoresDelPeriodo(tx, clienteId, periodo) : proveedoresValidos(proveedores);
  return leerMarcasProveedores(
    tx,
    lista.filter((p) => p.tipo === "6").map((p) => p.numero),
  );
}

/**
 * `proveedores`: los de las compras que esta petición va a evaluar (el CIIU y el historial se leen solo de ellos); sin ellos, los de todo
 * el periodo. Una acción sobre una fila pasa el suyo y se ahorra leer el de miles.
 */
export async function entornoDeReglas(
  tx: Tx,
  clienteId: string,
  periodo: string,
  proveedores?: readonly ProveedorDoc[],
): Promise<EntornoReglas> {
  const conocidos = await leerProveedoresConocidos(tx, clienteId, periodo);
  // 021, RF-089: las reglas que el estudio apagó (sin fila = encendida) no se evalúan. R-HIS no es hallazgo ni se evalúa aquí
  // (solo el worker la aplica en la descarga) y por eso no se pasan reglas aprendidas (P-3): corregir no devuelve la fila a la regla.
  const apagadas = (await leerReglasMotor(tx)).filas.filter((f) => !f.activa).map((f) => f.codigo as CodigoReglaMotor);
  // P-4: el XML simulado solo entra en las reglas con `XML_SIMULADO_EN_REGLAS=1` (apagado por defecto).
  const xmlSimuladoEnReglas = process.env.XML_SIMULADO_EN_REGLAS === "1";
  // 025 (D-8, D-9): el perfil fiscal se lee al evaluar. Solo si cumple U-4 (R-STD) hacen falta los proveedores con regla activa: R-STD no
  // los sugiere. Fuera de ese perfil el entorno es el de 021 (sin reglas aprendidas, P-3), así que R-NEW no cambia para nadie más.
  const cliente = await leerClienteDto(tx, clienteId);
  const perfil: PerfilCliente | undefined =
    cliente === null
      ? undefined
      : { zona: cliente.perfil.zona, ventasExoneradas: cliente.perfil.ventasExoneradas, ventasMixtas: cliente.perfil.ventasMixtas };
  const proveedoresConRegla = perfil !== undefined && cumpleModoEstandar(perfil) ? await leerProveedoresConRegla(tx, clienteId) : [];
  // 027, R-8: con R-GP apagada no se evalúa ni se puntúa, así que tampoco se lee su contexto.
  const gastos = apagadas.includes("R-GP") ? undefined : await contextoGastos(tx, clienteId, periodo, proveedores);
  // 033 (D-6): con R-ISC y R-ICB apagadas ninguna marca se usa, así que no se lee.
  const marcas: MarcasProveedores =
    apagadas.includes("R-ISC") && apagadas.includes("R-ICB")
      ? { proveedoresIsc: [], proveedoresIcbper: [] }
      : await marcasDe(tx, clienteId, periodo, proveedores);
  const evaluarDominio = crearEvaluarCompras(conocidos, {
    xmlSimuladoEnReglas,
    reglasApagadas: apagadas,
    proveedoresIsc: marcas.proveedoresIsc,
    proveedoresIcbper: marcas.proveedoresIcbper,
    ...(perfil === undefined ? {} : { perfil, proveedoresConRegla }),
    ...(gastos === undefined ? {} : { gastos }),
  });
  return {
    conocidos,
    evaluar: (fila) => evaluarDominio(aEvaluable(fila)),
    xmlSimuladoEnReglas,
    reglasApagadas: apagadas,
    gastos,
    marcas,
  };
}

/** El entorno de reglas de cada periodo (su historial de proveedores), leído una vez por periodo en la transacción. */
export function evaluarPorPeriodo(tx: Tx, clienteId: string): (periodo: string) => Promise<EvaluarCompra> {
  const memo = new Map<string, Promise<EvaluarCompra>>();
  return (periodo) => {
    let e = memo.get(periodo);
    if (e === undefined) {
      e = entornoDeReglas(tx, clienteId, periodo).then((x) => x.evaluar);
      memo.set(periodo, e);
    }
    return e;
  };
}

/** 058: un orden fuera de la lista o un cursor que no es de la petición son una query mal formada. */
const SOLICITUD_INVALIDA: ReadonlySet<string> = new Set(["solicitud_invalida", "orden_invalido", "cursor_invalido"]);

const CODIGOS_PROPIOS: ReadonlySet<string> = new Set<CodigoCompras>([
  "version_obsoleta",
  "fila_excluida",
  "no_excluida",
  "no_descartable",
  "duplicado",
  "fila_cambiada",
  "nada_que_deshacer",
  "nada_que_rehacer",
  "revisar_de_nuevo",
  "requiere_dato",
  "requiere_confirmacion",
  "montos_sin_confirmar",
  "requiere_eleccion_soles",
  "estado_invalido",
]);

/**
 * Un incumplimiento de regla de `packages/db` → su respuesta HTTP, sin mensajes crudos ni datos de la fila. `datoPedido` lo
 * aporta quien rechazó con `requiere_dato` (la regla no lo lleva en el error). Cualquier otro error pasa tal cual (el filtro
 * global lo responde 500 sin detalle).
 */
export function aErrorHttp(e: unknown, datoPedido?: "gravado" | "destino"): unknown {
  if (!(e instanceof ComprasReglaError)) return e;
  if (e.codigo === "no_encontrada") return new AccesoError("no_encontrado");
  if (SOLICITUD_INVALIDA.has(e.codigo)) return new AccesoError("solicitud_invalida");
  if (!CODIGOS_PROPIOS.has(e.codigo)) return e;
  const codigo = e.codigo as CodigoCompras;
  return new ComprasError(codigo, {
    ...(e.versionVigente === undefined ? {} : { versionVigente: e.versionVigente }),
    ...(codigo === "requiere_dato" && datoPedido !== undefined ? { dato: datoPedido } : {}),
    ...(codigo === "duplicado" && e.ids?.[0] !== undefined ? { id: e.ids[0] } : {}),
    ...(codigo === "fila_cambiada" && e.ids !== undefined ? { ids: e.ids } : {}),
  });
}

/** Un error de dinero del dominio (monto con más de 2 decimales, fuera de NUMERIC(14,2), suma que no cabe) es 400, no un 500. */
export function aSolicitudInvalida(e: unknown): unknown {
  return e instanceof DineroError ? new AccesoError("solicitud_invalida") : e;
}

/** La fila que se pidió, o el 404 de siempre (inexistente, de otro cliente, periodo o estudio, o descartada). */
export function exigir<T>(valor: T | null): T {
  if (valor === null) throw new AccesoError("no_encontrado");
  return valor;
}
