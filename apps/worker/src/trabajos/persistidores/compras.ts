// Persistidor de compras (spec 014, T13; D-1, D-3, D-4, D-18, DU-17, DU-20, DU-21). Valida con `Money`/`TipoCambio` del dominio y
// delega en `packages/db` (`leerExistentesCompras`, `insertarCompras`). Una compra descuadrada pero legible se guarda tal cual
// llegó (D-3); una ilegible lanza `fila_invalida` sin contenido y no se guarda nada de la descarga.
//
// Clave (`claveComprobante`): `tipo|SERIE|numero|tipoDoc|DOC`. Comparación (D-18): fecha, moneda, tipo de cambio, documento del
// proveedor, las 10 columnas de monto y el total, con los mismos nombres y escala que devuelve `leerExistentesCompras`; nunca
// la razón social. Lo guardado se compara con su versión 1 (el original del SIRE; en una agregada en dólares ya pasada a soles, esa
// conversión: 072, H-072-4), no con lo que el usuario corrigió después.
import {
  insertarCompras,
  leerEstadoPeriodo,
  comprasQueGananModificado,
  completarDatosCompras,
  leerExistentesCompras,
  leerProveedoresConocidos,
  leerReglasMotor,
  listarPorObtener,
  periodoCerrado,
  reevaluarSiCambia,
  reglasHistorialVigentes,
  tipoCambioConEscala,
  type CompraNueva,
  type MontosCompra,
} from "@contapp/db";
import { planificarObtencionXml } from "@contapp/domain";
import { validarFilaCompraSire } from "@contapp/sire-archivo";
import { ErrorDatos } from "@contapp/sunat";
import { ctxTenant, encolarLotesXml } from "../encolar-xml.js";
import { crearEvaluarCompras } from "./compras-evaluar.js";
import {
  codigosApagados,
  planificarHistorialDescarga,
} from "./compras-historial.js";
import { leerPerfilCliente, leerProveedoresConRegla } from "./compras-std.js";
import { contextoGastos } from "./contexto-gastos.js";
import { ErrorPropuesta } from "./errores.js";
import { evaluadorDelPeriodo, LOTE_REEVALUAR } from "./evaluador-periodo.js";
import { marcasDeProveedores } from "./marcas-catalogo.js";
import type {
  ContextoPersistidor,
  FilaPreparada,
  PersistidorLibro,
  TxPersistidor,
} from "./tipos.js";

/**
 * La validación de la fila vive en `@contapp/sire-archivo` (`validarFilaCompraSire`, movida en la spec 044 sin cambiar su lógica) para que
 * la vista previa de «Importar propuesta» rechace lo mismo que este persistidor. Aquí solo se arma la fila preparada.
 */
function prepararFila(cruda: unknown): FilaPreparada<CompraNueva> {
  const f = validarFilaCompraSire(cruda);
  // Ni el campo ni el valor: solo que una fila no se pudo leer.
  if (f === null) throw new ErrorPropuesta("fila_invalida");
  const tc = f.tipoCambio === null ? null : tipoCambioConEscala(f.tipoCambio);
  const montos: MontosCompra = { ...f.montos };
  return {
    clave: f.clave,
    tipo: f.tipo,
    serie: f.serie,
    numero: f.numero,
    campos: {
      fecha: f.fecha,
      moneda: f.moneda,
      tipoCambio: tc ?? "",
      docTipo: f.docTipo,
      docNumero: f.docNumero,
      ...montos,
    },
    datos: {
      clave: f.clave,
      tipoDoc: f.tipo,
      serie: f.serie,
      numero: f.numero,
      docTipo: f.docTipo,
      docNumero: f.docNumero,
      razonSocial: f.razonSocial,
      fecha: f.fecha,
      moneda: f.moneda,
      tipoCambio: tc,
      montos,
      // Spec 043: CAR, vencimiento, DAM y documento modificado (ya validados) van solo a `datos`: `campos` (la comparación con lo
      // guardado, D-18) no los mira, así que descargar de nuevo la misma propuesta no genera «distintas».
      ...(f.datosOficiales === undefined ? {} : { datosOficiales: f.datosOficiales }),
    },
  };
}

export const persistidorCompras: PersistidorLibro<CompraNueva> = {
  preparar(filas: readonly unknown[]) {
    return filas.map(prepararFila);
  },

  async leerExistentes(tx: TxPersistidor, ctx: ContextoPersistidor) {
    // `FOR SHARE` sobre el estado del periodo (y lo crea `abierto` si falta): una marca de `generado` concurrente espera a esta
    // transacción. `generado` y `enviado` (H-059b-1) rechazan la descarga antes de crear la propuesta; `revisado` se acepta (DU-21).
    const estado = await leerEstadoPeriodo(tx, ctx.clienteId, ctx.periodo, {
      compartido: true,
    });
    if (periodoCerrado(estado.estado)) throw new ErrorDatos();
    return leerExistentesCompras(tx, ctx.clienteId, ctx.periodo);
  },

  async completar(tx, ctx, iguales) {
    const filas = iguales.map((f) => ({ clave: f.clave, ...(f.datos.datosOficiales === undefined ? {} : { datosOficiales: f.datos.datosOficiales }) }));
    const porEvaluar = await comprasQueGananModificado(tx, ctx, filas);
    await completarDatosCompras(tx, ctx, filas);
    // Spec 053 (H-053-2): la fecha del documento modificado decide las tasas de IGV de una nota (R-3). Solo esas compras se vuelven a
    // evaluar, sobre su versión vigente: sin versión nueva, los montos y las correcciones del contador no cambian. La fecha de emisión
    // y el tipo no pasan por aquí: una fecha distinta es una diferencia (no se escribe) y otro tipo es otra clave.
    if (porEvaluar.length === 0) return;
    const evaluarDe = await evaluadorDelPeriodo(tx, ctx);
    for (let i = 0; i < porEvaluar.length; i += LOTE_REEVALUAR) {
      await reevaluarSiCambia(tx, ctx.clienteId, ctx.periodo, porEvaluar.slice(i, i + LOTE_REEVALUAR), { evaluarDe, bloqueo: "funcion" });
    }
  },

  async insertar(tx, ctx, propuestaId, nuevas) {
    if (nuevas.length === 0) return { segunHistorial: 0 };
    const conocidos = await leerProveedoresConocidos(
      tx,
      ctx.clienteId,
      ctx.periodo,
    );
    // Spec 021 (D-8): las reglas vigentes se leen primero (toman el advisory compartido del estudio hasta el fin de la
    // transacción) y después los interruptores: una descarga aplica con el interruptor que leyó. Con R-HIS apagado no hay reglas.
    const reglas = await reglasHistorialVigentes(tx, ctx.clienteId, ctx.periodo);
    const reglasApagadas = codigosApagados(await leerReglasMotor(tx));
    const rHisActiva = !reglasApagadas.includes("R-HIS");
    // Spec 025 (D-8, D-9): el perfil del cliente (R-STD) y los proveedores con regla activa, sea cual sea su periodo: R-NEW y R-STD
    // no los sugieren. Se leen en esta transacción, después de las reglas de R-HIS (mismo orden de bloqueo).
    const perfil = await leerPerfilCliente(tx, ctx.clienteId);
    const conRegla = await leerProveedoresConRegla(tx, ctx.clienteId);
    const datos = nuevas.map((n) => n.datos);
    // Spec 033 (D-1, D-6): las marcas del catálogo global de los proveedores de la descarga, en esta misma transacción.
    const marcas = await marcasDeProveedores(
      tx,
      datos.map((x) => ({ tipo: x.docTipo, numero: x.docNumero })),
    );
    // Spec 027 (D-5, R-8): el contexto de R-GP del estudio (diccionario, umbral, CIIU, categorías e historial de los proveedores de
    // la descarga) para las compras cuyo comprobante ya tiene XML guardado; sin XML la R-GP no evalúa nada (U-9).
    const gastos = await contextoGastos(
      tx,
      ctx.clienteId,
      ctx.periodo,
      datos.map((x) => ({ tipo: x.docTipo, numero: x.docNumero })),
    );
    // Sin reglas vigentes (o con R-HIS apagado, que no las devuelve) no hay nada que planificar: `insertarCompras` igual que antes.
    const planificado =
      reglas.length > 0 && rHisActiva
        ? planificarHistorialDescarga(datos, reglas, rHisActiva)
        : null;
    await insertarCompras(
      tx,
      { clienteId: ctx.clienteId, periodo: ctx.periodo, propuestaId },
      datos,
      // H-016-13: la misma bandera P-4 que `xml.obtener` y el backend, leída en cada descarga; `insertarCompras` pasa a `evaluar`
      // el XML guardado del comprobante de cada compra nueva.
      {
        evaluar: crearEvaluarCompras(conocidos, {
          xmlSimuladoEnReglas: process.env.XML_SIMULADO_EN_REGLAS === "1",
          reglasApagadas,
          proveedoresConRegla: conRegla,
          perfil,
          gastos,
          ...marcas,
        }),
        ...(planificado === null ? {} : { historial: planificado.historial }),
      },
    );
    return { segunHistorial: planificado === null ? 0 : planificado.contar() };
  },

  /**
   * Spec 016 (CA-10): tras CADA descarga confirmada se piden los XML que falten, en lotes de 100 con prioridad `programado` y las
   * filas con hallazgos primero. Lo guardado y lo ya pedido o definitivamente fallido no se vuelve a pedir.
   */
  async trasConfirmar(ctx) {
    const lotes = await ctx.db.withTenant(ctxTenant(ctx), async (tx) =>
      planificarObtencionXml(await listarPorObtener(tx, ctx.clienteId, ctx.periodo)),
    );
    if (lotes.length === 0) return;
    await encolarLotesXml(
      {
        db: ctx.db,
        ...(ctx.redis === undefined ? {} : { redis: ctx.redis }),
        ...(ctx.prefijo === undefined ? {} : { prefijo: ctx.prefijo }),
      },
      {
        tenantId: ctx.tenantId,
        ...(ctx.trabajoId === undefined ? {} : { trabajoId: ctx.trabajoId }),
        clienteId: ctx.clienteId,
        usuarioId: ctx.usuarioId,
        periodo: ctx.periodo,
        lotes,
      },
    );
  },
};
