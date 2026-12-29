import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  guardarDocumentoXml,
  leerClienteDto,
  leerFilaVenta,
  leerXmlVigente,
  type Alcance,
  type ContappDb,
  type Tx,
  type XmlVigente,
} from "@contapp/db";
import { compararIdentidadVenta, MontoFueraDeRangoError } from "@contapp/domain";
import { detalleVentaSchema, type DetalleVentaDto } from "@contapp/shared";
import { ArchivoNoEncontradoError, type StorageProvider } from "@contapp/storage";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { XmlError } from "../compras/errores-xml.js";
import { bytesDeCuerpo, leerXml, rutaNueva, sha256De } from "../compras/xml-entrada.js";
import { rutaDelCliente, type XmlDescargable } from "../compras/xml.service.js";
import { STORAGE } from "../storage/storage.module.js";
import { exigirCliente, idDe, periodoDe } from "./apoyo.js";
import { aDetalleVenta, aplicaXmlVenta } from "./detalle-venta.js";
import { VentasError } from "./errores.js";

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
  private readonly log = new Logger(LupaVentasService.name);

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
   * puerta: descarta toda clave que el DTO no declara aunque la lectura de `packages/db` las traiga. Si base, IGV o «no gravado», ya
   * sumados, no caben en NUMERIC(14,2), 422 `resumen_fuera_de_rango` como el resumen: no hay cifra que mostrar (H-060-3).
   */
  async leer(tx: Tx, clienteId: string, periodo: string, ventaId: string): Promise<DetalleVentaDto> {
    const { venta, cliente, xml } = await this.cargar(tx, clienteId, periodo, ventaId);
    try {
      return detalleVentaSchema.parse(aDetalleVenta(venta, cliente.ruc, xml));
    } catch (e) {
      if (e instanceof MontoFueraDeRangoError) throw new VentasError("resumen_fuera_de_rango");
      throw e;
    }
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

  /**
   * HU-22 (spec 034, D-3, D-4): sube el XML de una venta (cuerpo crudo, hasta 1 MiB). Se parsea con el parser del dominio ANTES de
   * tocar BD o storage. Dentro de `withTenant`: cliente del alcance (404) y no archivado (409), identidad (422 `xml_ajeno` con los
   * campos que difieren, sin datos del XML) y 409 `xml_existente` con uno real o subido; se escribe el archivo y en la MISMA
   * transacción se inserta `documento_xml`. No re-evalúa compras (una venta no tiene evaluación). Cualquier estado del periodo.
   * Si la transacción falla, el archivo se borra (mejor esfuerzo, sin ruta en el log).
   */
  async subir(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    ventaCruda: string,
    cuerpo: unknown,
  ): Promise<DetalleVentaDto> {
    const periodo = periodoDe(periodoCrudo);
    const ventaId = idDe(ventaCruda);
    const bytes = bytesDeCuerpo(cuerpo);
    const xml = leerXml(bytes);
    const ctx = contextoDe(sesion);
    let rutaEscrita: string | null = null;
    try {
      return await this.db.withTenant(ctx, async (tx) => {
        await exigirCliente(tx, clienteId, alcance, true);
        const { venta, cliente, xml: vigente } = await this.cargar(tx, clienteId, periodo, ventaId);
        const identidad = compararIdentidadVenta(xml, {
          rucCliente: cliente.ruc,
          venta: {
            tipoDoc: venta.tipo,
            serie: venta.serie,
            numero: venta.numero,
            docTipo: venta.tipoDocContraparte,
            docNumero: venta.docContraparte,
          },
        });
        if (!identidad.ok) throw new XmlError("xml_ajeno", identidad.campos);
        if (vigente !== null && vigente.origen !== "simulado") throw new XmlError("xml_existente");
        const ruta = rutaNueva(ctx.tenantId, clienteId);
        await this.storage.guardar(ruta, bytes);
        rutaEscrita = ruta;
        const guardado = await guardarDocumentoXml(tx, {
          rucEmisor: cliente.ruc,
          tipo: venta.tipo,
          serie: venta.serie,
          numero: venta.numero,
          clienteId,
          origen: "subido",
          ruta,
          sha256: sha256De(bytes),
          tamano: bytes.length,
          detalle: xml,
          subidoPor: ctx.userId,
        });
        if (guardado === "existente_no_simulado") throw new XmlError("xml_existente");
        return this.leer(tx, clienteId, periodo, ventaId);
      });
    } catch (e) {
      if (rutaEscrita !== null) await this.limpiar(rutaEscrita);
      throw e;
    }
  }

  /** Borra un archivo que ninguna fila referencia (mejor esfuerzo). Nunca lleva la ruta ni la causa al log (D-8). */
  private async limpiar(ruta: string): Promise<void> {
    try {
      await this.storage.eliminar(ruta);
    } catch {
      this.log.warn("No se pudo borrar un archivo de XML sin fila en la BD");
    }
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
