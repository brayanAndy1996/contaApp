import { Inject, Injectable } from "@nestjs/common";
import { auditarSolicitudCruce, leerFilasVentas, leerUltimoCruce, type Alcance, type ContappDb, type EmitidoNuevo } from "@contapp/db";
import { cruzarEmitidos } from "@contapp/domain";
import type { CruceVentasDto, EmitidoDto } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { conReintentoUnico, exigirCredencialSol } from "../buzon/apoyo.js";
import { contextoDe } from "../clientes/contexto.js";
import { Encolador } from "../trabajos/encolador.js";
import { exigirCliente, idDe, periodoDe, periodoSinFuturoDe } from "./apoyo.js";

const CRUZAR = "sol.ventas.cruzar";

/** Un emitido en la forma que pide el dominio (cadenas) sin perder el original que viaja al DTO. */
interface Cotejable {
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly fechaEmision: string;
  readonly tipoDocReceptor: string;
  readonly docReceptor: string;
  readonly nombreReceptor: string;
  readonly moneda: string;
  readonly tipoCambio: string | null;
  readonly baseGravada: string | null;
  readonly igv: string | null;
  readonly exonerada: string | null;
  readonly inafecta: string | null;
  readonly isc: string | null;
  readonly icbper: string | null;
  readonly otros: string | null;
  readonly total: string;
  readonly estado: string;
  readonly fuente: string;
  readonly original: EmitidoNuevo;
}

const aCotejable = (e: EmitidoNuevo): Cotejable => ({ ...e, tipoDocReceptor: e.tipoDocReceptor ?? "", nombreReceptor: e.nombreReceptor ?? "", original: e });

/** Fila del cruce → `EmitidoDto`: lo que SOL no da sigue siendo `null` (no `0.00`) y nada más sale de la fila. */
function aEmitidoDto(e: EmitidoNuevo): EmitidoDto {
  return {
    tipo: e.tipo,
    serie: e.serie,
    numero: e.numero,
    clave: e.clave,
    fechaEmision: e.fechaEmision,
    tipoDocReceptor: e.tipoDocReceptor,
    docReceptor: e.docReceptor,
    nombreReceptor: e.nombreReceptor,
    moneda: e.moneda,
    tipoCambio: e.tipoCambio,
    baseGravada: e.baseGravada,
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

/**
 * Cruce de las ventas con los emitidos en SOL (spec 035, D-5, D-6, D-9). El backend NUNCA llama a SOL ni toca la clave: `solicitar`
 * solo encola `sol.ventas.cruzar` (008) con `{periodo}` y `leer` calcula, al leer, el último cruce contra las ventas ACTUALES del
 * periodo (lo agregado después desaparece de los faltantes sin recruzar). Toda consulta va dentro de `withTenant`; ningún error ni
 * traza lleva datos del cliente, montos ni documentos.
 */
@Injectable()
export class CruceVentasService {
  constructor(
    @Inject(DB) private readonly db: Pick<ContappDb, "withTenant">,
    @Inject(Encolador) private readonly encolador: Encolador,
  ) {}

  /**
   * `trabajoId` del trabajo: el nuevo o el vivo del mismo cliente y periodo (dedupe de 008). Corre en cualquier estado del periodo.
   * Orden: periodo (400) → cliente del alcance (404; archivado 409) → clave SOL (409), todo en la misma transacción que el encolado.
   * El cuerpo no se lee: nada de él llega al trabajo ni a la respuesta.
   */
  async solicitar(sesion: SesionResuelta, alcance: Alcance, clienteCrudo: string, periodoCrudo: string): Promise<{ trabajoId: string }> {
    // Un periodo mal formado o posterior al mes en curso es un 400 sin encolar (SOL no tiene emitidos de un mes que no ocurrió).
    const periodo = periodoSinFuturoDe(periodoCrudo);
    // La guarda de alcance acepta el UUID en cualquier grafía; la clave de dedupe va con el id en minúsculas.
    const clienteId = clienteCrudo.toLowerCase();
    const ctx = contextoDe(sesion);
    const r = await conReintentoUnico(() =>
      this.encolador.encolarCon(
        ctx,
        { tipo: CRUZAR, clienteId, parametros: { periodo }, prioridad: "interactivo", creadoPor: ctx.userId },
        async (tx) => {
          await exigirCliente(tx, clienteId, alcance, true);
          await exigirCredencialSol(tx, clienteId);
        },
        // Se audita solo el pedido que crea el trabajo: uno repetido comparte el vivo (dedupe de 008) y no deja otra fila.
        async (tx, resultado) => {
          if (resultado.nuevo) await auditarSolicitudCruce(tx, { clienteId, periodo });
        },
      ),
    );
    return { trabajoId: r.trabajo.id };
  }

  /** D-5, D-6: el último cruce del cliente y periodo contra las ventas actuales; `sin_cruce` si nunca se cruzó. Solo lectura. */
  async leer(sesion: SesionResuelta, alcance: Alcance, clienteCrudo: string, periodoCrudo: string): Promise<CruceVentasDto> {
    const periodo = periodoDe(periodoCrudo);
    const clienteId = idDe(clienteCrudo).toLowerCase();
    const { cruce, ventas } = await this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      const ultimo = await leerUltimoCruce(tx, clienteId, periodo);
      return { cruce: ultimo, ventas: ultimo === null ? [] : await leerFilasVentas(tx, clienteId, periodo) };
    });
    if (cruce === null) return { estado: "sin_cruce" };
    const emitidos = cruce.filas.map(aCotejable);
    // Toda venta del periodo (sire, manual y excluida) cuenta como presente: el dominio compara por clave normalizada y separa
    // los vigentes que están como excluidos (059a R-4).
    const { faltantes, excluidas } = cruzarEmitidos(
      emitidos.filter((e) => e.estado !== "anulado"),
      ventas.map((v) => ({ tipo: v.tipo, serie: v.serie, numero: v.numero, excluida: v.exclusion !== null })),
    );
    // Los anulados son informativos (P-3): salen todos, estén o no en la propuesta (`cruzarEmitidos` omite los presentes de ambas
    // listas, por eso se le llama otra vez con `[]`), ordenados como los faltantes y sin «Agregar».
    const { anulados } = cruzarEmitidos(
      emitidos.filter((e) => e.estado === "anulado"),
      [],
    );
    return {
      estado: "listo",
      ejecutadoEn: cruce.ejecutadoEn.toISOString(),
      conteos: { emitidos: cruce.emitidos, vigentes: cruce.vigentes, anulados: cruce.anulados, faltantes: faltantes.length },
      faltantes: faltantes.map((f) => aEmitidoDto(f.original)),
      anulados: anulados.map((a) => aEmitidoDto(a.original)),
      excluidas: excluidas.map((x) => aEmitidoDto(x.original)),
    };
  }
}
