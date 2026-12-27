import { Inject, Injectable } from "@nestjs/common";
import {
  agregarCompra,
  aplicarAccion,
  confirmarCorreccion,
  descartar,
  leerDetalleCompra,
  leerEstadosMontos,
  leerExtrasGrilla,
  leerHallazgosVigentes,
  type Alcance,
  type ContappDb,
  type DetalleCompraLeido,
  type ExtrasGrillaCompra,
  type MontosCompra,
  type TransformarCompra,
  type Tx,
} from "@contapp/db";
import {
  altaEnSoles,
  aplicarEdicion,
  claveComprobante,
  COLUMNAS_COMPRA,
  Money,
  MontosComprobante,
  type CambiosMontos,
  type CuadreEdicion,
  type DocumentoMoneda,
} from "@contapp/domain";
import {
  aceptarSugerenciaSchema,
  agregarCompraSchema,
  calcularCompraSchema,
  clasificarCompraSchema,
  corregirCompraSchema,
  descartarCompraSchema,
  editarCompraSchema,
  excluirCompraSchema,
  restaurarCompraSchema,
  vistaCorregirCompraSchema,
  vistaSolesSchema,
  type AccionCompraRespuesta,
  type CalcularRespuesta,
  type AgregarCompra,
  type CuadreCompra,
  type DatosOficialesCompraEdicion,
  type EditarCompra,
  type VistaCorregirRespuesta,
  type VistaSolesRespuesta,
} from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { exigirCliente, idDe, periodoDe } from "./apoyo.js";
import { ComprasError } from "./errores.js";
import { fechasDe } from "./evaluable.js";
import { aErrorHttp, aSolicitudInvalida, entornoDeReglas, exigir, exigirEscritura, type EntornoReglas } from "./escritura.js";
import {
  calcularCorreccion,
  conMarca,
  estadosUnaVez,
  montosACadenas,
  montosDeDominio,
  transformarClasificar,
  transformarCorregir,
  transformarEditar,
  transformarExcluir,
  transformarRestaurar,
  transformarSugerencia,
} from "./transformar.js";
import { aFilaDetalle } from "./vistas.js";

type AccionDeFila = "clasificar" | "editar" | "corregir" | "sugerencia" | "excluir" | "restaurar";

const aCuadre = (c: CuadreEdicion): CuadreCompra => ({ cuadra: c.cuadra, celdas: c.celdas.map((x) => ({ ...x })) });

/** El cuadre por celda de una fila, con la misma función pura que editar y calcular (D-5, D-16). */
function cuadreDe(
  c: DetalleCompraLeido["compra"],
  cambios: CambiosMontos = {},
): CuadreCompra {
  return aCuadre(aplicarEdicion(montosDeDominio(c), cambios, fechasDe(c), c).cuadre);
}

/**
 * Acciones sobre UNA compra (spec 014, D-2, D-4 a D-7, D-9, D-11, D-16): clasificar, editar, corregir (058b), calcular, aceptar sugerencia,
 * excluir, restaurar, agregar y descartar. Toda escritura va dentro de `withTenant` y comprueba, en este orden, el cliente
 * (alcance y archivado), el estado del periodo con el permiso de la sesión y, ya en `packages/db`, la versión base: una
 * versión nueva y su operación se escriben o no se escribe nada. `packages/db` no depende de `domain`: el cálculo de la
 * versión nueva (`transformar`) y la re-evaluación de reglas (`evaluar`) entran inyectados.
 */
@Injectable()
export class AccionesComprasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  clasificar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = clasificarCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "clasificar",
      versionBase: v.data.versionBase,
      parametros: { destino: v.data.destino },
      armar: () => transformarClasificar,
    });
  }

  editar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = editarCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "editar",
      versionBase: v.data.versionBase,
      // Spec 043: las columnas de monto y, aparte, los datos para SUNAT (mezcla por dato).
      parametros: editarParametros(v.data.cambios),
      armar: () => transformarEditar,
    });
  }

  /** 058b (R-5 a R-9): fecha y tipo de cambio. 409 `montos_sin_confirmar`, 422 `requiere_eleccion_soles`. */
  corregir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = corregirCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const { versionBase, ...cambios } = v.data;
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "corregir",
      versionBase,
      parametros: cambios,
      armar: (_entorno, tx) => transformarCorregir(async () => exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId))),
    });
  }

  excluir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = excluirCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "excluir",
      versionBase: v.data.versionBase,
      parametros: { motivo: v.data.motivo },
      armar: () => transformarExcluir,
      // DU-16: excluir una agregada equivale a descartarla (se quita, no queda `excluida`).
      comoDescarte: v.data.motivo,
    });
  }

  restaurar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = restaurarCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "restaurar",
      versionBase: v.data.versionBase,
      parametros: {},
      armar: () => transformarRestaurar,
    });
  }

  /** D-4: aceptar la sugerencia guardada de la versión base. 409 `revisar_de_nuevo`, 422 `requiere_dato` (con el dato). */
  aceptarSugerencia(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodo: string,
    compraId: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const v = aceptarSugerenciaSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const { regla, confirmar, dato } = v.data;
    const id = compraId;
    return this.deFila(sesion, alcance, permisos, clienteId, periodo, compraId, {
      accion: "sugerencia",
      versionBase: v.data.versionBase,
      parametros: { regla },
      armar: (entorno, tx, alPedirDato) =>
        transformarSugerencia({
          cargarHallazgos: () => leerHallazgosVigentes(tx, [id.toLowerCase()]),
          conocidos: entorno.conocidos,
          evaluar: entorno.evaluar,
          xmlSimuladoEnReglas: entorno.xmlSimuladoEnReglas,
          reglasApagadas: entorno.reglasApagadas,
          ...(entorno.gastos === undefined ? {} : { gastos: entorno.gastos }),
          marcas: entorno.marcas,
          alAceptarMover: async (compra, senal) => {
            await confirmarCorreccion(tx, { compraId: compra, senal });
          },
          enMasa: false,
          regla,
          confirmar: confirmar === true,
          dato,
          alPedirDato,
        }),
    });
  }

  /** D-16: vista previa. Mismo cálculo y mismo bloqueo por estado que editar, pero sin versión base y sin escribir nada. */
  async calcular(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    compraCruda: string,
    cuerpo: unknown,
  ): Promise<CalcularRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const v = calcularCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const compraId = idDe(compraCruda);
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirEscritura(tx, alcance, permisos, clienteId, periodo, { crear: false, archivado: false });
      const previo = exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId));
      try {
        const r = aplicarEdicion(montosDeDominio(previo.compra), v.data.cambios as CambiosMontos, fechasDe(previo.compra), previo.compra);
        return { total: r.total.toString(), cuadre: aCuadre(r.cuadre) };
      } catch (e) {
        throw aSolicitudInvalida(e);
      }
    });
  }

  /**
   * 058b (R-7): lo que haría `corregir`, con el mismo cálculo. Permiso y estado, como `calcular`; no escribe ni pide versión base. Si falta
   * elegir qué hacer con los soles, no es un error: `eleccion` dice por qué y no hay `despues`.
   */
  async vistaCorregir(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    compraCruda: string,
    cuerpo: unknown,
  ): Promise<VistaCorregirRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const v = vistaCorregirCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const compraId = idDe(compraCruda);
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirEscritura(tx, alcance, permisos, clienteId, periodo, { crear: false, archivado: false });
      const previo = exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId));
      const { fecha, tipoCambio, montos } = previo.compra;
      const antes = { fecha, tipoCambio, montos: { ...montos } };
      const r = calcularCorreccion(previo, v.data);
      if (r.ok) {
        return {
          antes,
          despues: { fecha: r.fecha, tipoCambio: r.tipoCambio, montos: montosACadenas(r.montos) },
          dolares: r.dolares === null ? null : montosACadenas(r.dolares),
          eleccion: null,
          cuadre: aCuadre(r.cuadre),
          avisos: [...r.avisos],
        };
      }
      if (r.rechazo === "requiere_eleccion_soles")
        return { antes, despues: null, dolares: null, eleccion: r.motivo, cuadre: null, avisos: [] };
      if (r.rechazo === "montos_sin_confirmar") throw new ComprasError(r.rechazo);
      throw new AccesoError(r.rechazo);
    });
  }

  /** 072 (P-3): lo que guardaría el alta en dólares, antes de guardar. Solo calcula: no escribe ni mira el estado del periodo. */
  async vistaSoles(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<VistaSolesRespuesta> {
    periodoDe(periodoCrudo);
    const v = vistaSolesSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    await this.db.withTenant(contextoDe(sesion), (tx) => exigirCliente(tx, clienteId, alcance, false));
    return { montos: montosDeAlta(v.data, v.data.montos as CambiosMontos) };
  }

  /** D-7: alta manual (`origen = agregada`, versión 1). 409 `duplicado` con el id de la existente. */
  async agregar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const v = agregarCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const c = v.data;
    const montos = montosDeAgregada(c);
    const ctx = contextoDe(sesion);
    return this.db.withTenant(ctx, async (tx) => {
      await exigirEscritura(tx, alcance, permisos, clienteId, periodo, { crear: true, archivado: true });
      // 027: el contexto de gastos se lee solo para el proveedor de la compra nueva.
      const entorno = await entornoDeReglas(tx, clienteId, periodo, [{ tipo: c.proveedor.tipo, numero: c.proveedor.numero.toUpperCase() }]);
      const id = await altaCompra(tx, ctx.userId, clienteId, periodo, c, montos, entorno);
      return respuestaDe(tx, clienteId, periodo, id);
    });
  }

  /** D-7: solo una agregada se descarta (409 `no_descartable` si es del SIRE). No entra en deshacer (DU-14). */
  async descartar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    compraCruda: string,
    cuerpo: unknown,
  ): Promise<AccionCompraRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const v = descartarCompraSchema.safeParse(cuerpo);
    if (!v.success) throw new AccesoError("solicitud_invalida");
    const compraId = idDe(compraCruda);
    const ctx = contextoDe(sesion);
    return this.db.withTenant(ctx, async (tx) => {
      await exigirEscritura(tx, alcance, permisos, clienteId, periodo, { crear: true, archivado: true });
      const previo = exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId));
      // Antes de descartarla: después ya no es una compra viva.
      const extras = await extrasDe(tx, compraId);
      try {
        await descartar(tx, { compraId, versionBase: v.data.versionBase, usuarioId: ctx.userId });
      } catch (e) {
        throw aErrorHttp(e);
      }
      return { fila: aFilaDetalle(previo, extras), cuadre: cuadreDe(previo.compra) };
    });
  }

  private async deFila(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    compraCruda: string,
    o: {
      accion: AccionDeFila;
      versionBase: number;
      parametros: unknown;
      armar: (
        entorno: EntornoReglas,
        tx: Tx,
        alPedirDato: (dato: "gravado" | "destino") => void,
      ) => TransformarCompra;
      /** Excluir: si la fila es una agregada se descarta; el motivo se informa como si estuviera excluida. */
      comoDescarte?: string;
    },
  ): Promise<AccionCompraRespuesta> {
    const periodo = periodoDe(periodoCrudo);
    const compraId = idDe(compraCruda);
    const ctx = contextoDe(sesion);
    return this.db.withTenant(ctx, async (tx) => {
      await exigirEscritura(tx, alcance, permisos, clienteId, periodo, { crear: true, archivado: true });
      // La compra de otro cliente, periodo o estudio es 404: `packages/db` busca por id y no conoce el cliente.
      const previo = exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId));
      if (o.comoDescarte !== undefined && previo.compra.origen === "agregada") {
        const extras = await extrasDe(tx, compraId);
        try {
          await descartar(tx, { compraId, versionBase: o.versionBase, usuarioId: ctx.userId });
        } catch (e) {
          throw aErrorHttp(e);
        }
        const fila = aFilaDetalle(previo, extras);
        return { fila: { ...fila, excluida: true, motivo: o.comoDescarte }, cuadre: cuadreDe(previo.compra) };
      }
      // 027: el contexto de gastos se lee solo para el proveedor de la fila (el CIIU y el historial no dependen de las demás).
      const entorno = await entornoDeReglas(tx, clienteId, periodo, [
        { tipo: previo.compra.docTipo, numero: previo.compra.docNumero },
      ]);
      let datoPedido: "gravado" | "destino" | undefined;
      try {
        await aplicarAccion(
          tx,
          { compraId, versionBase: o.versionBase, accion: o.accion, parametros: o.parametros, usuarioId: ctx.userId },
          {
            transformar: conMarca(
              o.armar(entorno, tx, (d) => {
                datoPedido = d;
              }),
              estadosUnaVez(() => leerEstadosMontos(tx, clienteId, periodo, [compraId.toLowerCase()])),
            ),
            evaluar: entorno.evaluar,
          },
        );
      } catch (e) {
        throw aErrorHttp(e, datoPedido);
      }
      return respuestaDe(tx, clienteId, periodo, compraId);
    });
  }
}

/** `cambios` de la edición → lo que recibe `transformarEditar`: las columnas de monto y `datosOficiales` (si viene) por separado. */
function editarParametros(cambios: EditarCompra["cambios"]): { cambios: CambiosMontos; datosOficiales?: DatosOficialesCompraEdicion } {
  const { datosOficiales, ...montos } = cambios;
  return { cambios: montos as CambiosMontos, ...(datosOficiales === undefined ? {} : { datosOficiales }) };
}

/**
 * Las columnas de un alta (a mano, desde XML o en la vista previa) tal como se guardan: el total es su suma y, si el comprobante es en
 * dólares, se convierten aquí y solo aquí (072, R-2). Un monto o tipo de cambio que el dominio no acepta es 400.
 */
function montosDeAlta(documento: DocumentoMoneda, montos: CambiosMontos): MontosCompra {
  try {
    const { moneda } = documento;
    const total = Money.suma(COLUMNAS_COMPRA.map((k) => Money.desde(montos[k] ?? "0.00", moneda)), moneda);
    return montosACadenas(altaEnSoles(MontosComprobante.desde(moneda, { ...montos, total: total.toString() }), documento));
  } catch (e) {
    throw aSolicitudInvalida(e);
  }
}

/** Los montos con que se guarda la compra agregada: el cuerpo ya validado, en soles. */
export const montosDeAgregada = (c: AgregarCompra): MontosCompra =>
  montosDeAlta({ moneda: c.moneda, tipoCambio: c.tipoCambio ?? null }, c.montos as CambiosMontos);

/**
 * Alta de la compra `agregada` en versión 1 dentro de la transacción de quien llama (D-7; también «agregar desde XML», 016).
 * Devuelve el id; el comprobante repetido es 409 `duplicado` con el id de la existente.
 */
export async function altaCompra(
  tx: Tx,
  usuarioId: string,
  clienteId: string,
  periodo: string,
  c: AgregarCompra,
  montos: MontosCompra,
  entorno: EntornoReglas,
): Promise<string> {
  const docNumero = c.proveedor.numero.toUpperCase();
  try {
    const { id } = await agregarCompra(
      tx,
      {
        clienteId,
        periodo,
        usuarioId,
        accion: "agregada",
        identidad: {
          clave: claveComprobante(
            { tipo: c.tipo, serie: c.serie, numero: c.numero },
            { tipo: c.proveedor.tipo, numero: docNumero },
          ),
          tipoDoc: c.tipo,
          serie: c.serie,
          numero: c.numero,
          docTipo: c.proveedor.tipo,
          docNumero,
          razonSocial: c.proveedor.razonSocial,
          fecha: c.fecha,
          moneda: c.moneda,
          tipoCambio: c.tipoCambio ?? null,
        },
        montos,
        // Spec 043: CAR, vencimiento, DAM y documento modificado de la versión 1 de una compra agregada (alta manual).
        ...(c.datosOficiales === undefined ? {} : { datosOficiales: c.datosOficiales }),
      },
      { evaluar: entorno.evaluar },
    );
    return id;
  } catch (e) {
    throw aErrorHttp(e);
  }
}

/** 058 (R-1): glosa y corregida de una compra ya leída de este cliente y periodo en la misma transacción. */
export const extrasDe = async (tx: Tx, compraId: string): Promise<ExtrasGrillaCompra> =>
  exigir((await leerExtrasGrilla(tx, [compraId])).get(compraId.toLowerCase()) ?? null);

/** La fila tal como quedó (versión vigente, hallazgos re-evaluados) y su cuadre. */
export async function respuestaDe(tx: Tx, clienteId: string, periodo: string, compraId: string): Promise<AccionCompraRespuesta> {
  const d = exigir(await leerDetalleCompra(tx, clienteId, periodo, compraId));
  return { fila: aFilaDetalle(d, await extrasDe(tx, compraId)), cuadre: cuadreDe(d.compra) };
}
