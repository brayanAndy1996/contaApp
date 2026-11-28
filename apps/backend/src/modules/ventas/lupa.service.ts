import { Inject, Injectable } from "@nestjs/common";
import {
  leerClienteDto,
  leerFilaVenta,
  leerXmlVigente,
  type Alcance,
  type ContappDb,
  type Tx,
  type XmlVigente,
} from "@contapp/db";
import { detalleVentaSchema, type DetalleVentaDto } from "@contapp/shared";
import { ArchivoNoEncontradoError, type StorageProvider } from "@contapp/storage";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { rutaDelCliente, type XmlDescargable } from "../compras/xml.service.js";
import { STORAGE } from "../storage/storage.module.js";
import { exigirCliente, idDe, periodoDe } from "./apoyo.js";
import { aDetalleVenta, aplicaXmlVenta } from "./detalle-venta.js";

/** Solo letras, dígitos, punto y guion en el nombre del adjunto: la identidad ya viene validada, esto es el cinturón. */
const nombreSeguro = (texto: string): string => texto.replace(/[^A-Za-z0-9._-]/g, "_");

/**
 * Lupa de ventas, lectura (spec 034, D-1, D-2, D-5, D-8): detalle y descarga del XML de una venta. Solo lectura: no encola, no
 * escribe y no re-parsea el XML (lee el `detalle` jsonb guardado). El XML se busca por identidad (emisor = RUC del cliente, tipo,
 * serie y número de la venta). Una venta de otro cliente, periodo o estudio, inexistente o mal formada da el mismo 404. Ningún
 * log ni error lleva el XML, montos, glosas, razones sociales ni rutas de storage (D-8).
 */
@Injectable()
export class LupaVentasService {
  constructor(
    @Inject(DB) private readonly db: Pick<ContappDb, "withTenant">,
    @Inject(STORAGE) private readonly storage: StorageProvider,
  ) {}

  async detalle(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
  ): Promise<DetalleVentaDto> {
    const periodo = periodoDe(periodoCrudo);
    const ventaId = idDe(ventaCruda);
    return this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      return this.leer(tx, clienteId, periodo, ventaId);
    });
  }

  /**
   * El DTO de la venta dentro de la transacción de quien llama (404 si no es de este cliente y periodo). El esquema es la última
   * puerta: descarta toda clave que el DTO no declara aunque la lectura de `packages/db` las traiga.
   */
  async leer(tx: Tx, clienteId: string, periodo: string, ventaId: string): Promise<DetalleVentaDto> {
    const { venta, cliente, xml } = await this.cargar(tx, clienteId, periodo, ventaId);
    return detalleVentaSchema.parse(aDetalleVenta(venta, cliente.ruc, xml));
  }

  private async cargar(tx: Tx, clienteId: string, periodo: string, ventaId: string) {
    const venta = await leerFilaVenta(tx, clienteId, periodo, ventaId);
    if (venta === null) throw new AccesoError("no_encontrado");
    const cliente = await leerClienteDto(tx, clienteId);
    if (cliente === null) throw new AccesoError("no_encontrado");
    const xml: XmlVigente | null = aplicaXmlVenta(venta.tipo)
      ? await leerXmlVigente(tx, clienteId, {
          rucEmisor: cliente.ruc,
          tipo: venta.tipo,
          serie: venta.serie,
          numero: venta.numero,
        })
      : null;
    return { venta, cliente, xml };
  }

  /** Los bytes tal cual se guardaron. 404 si la venta no es de este alcance o no tiene XML. */
  async descargar(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
  ): Promise<XmlDescargable> {
    const periodo = periodoDe(periodoCrudo);
    const ventaId = idDe(ventaCruda);
    const ctx = contextoDe(sesion);
    const { nombre, ruta } = await this.db.withTenant(ctx, async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const { venta, cliente, xml } = await this.cargar(tx, clienteId, periodo, ventaId);
      if (xml === null) throw new AccesoError("no_encontrado");
      const partes = [cliente.ruc, venta.tipo, venta.serie.toUpperCase(), venta.numero.replace(/^0+(?=.)/, "")];
      return { nombre: `${partes.map(nombreSeguro).join("-")}.xml`, ruta: xml.ruta };
    });
    // H-016-7: solo se lee una ruta del estudio de la sesión y del cliente de la URL; otra (fila corrupta) es como no tener XML.
    if (!rutaDelCliente(ruta, ctx.tenantId, clienteId)) throw new AccesoError("no_encontrado");
    try {
      return { nombre, bytes: await this.storage.leer(ruta) };
    } catch (e) {
      if (e instanceof ArchivoNoEncontradoError) throw new AccesoError("no_encontrado");
      throw e;
    }
  }
}
