import { Inject, Injectable } from "@nestjs/common";
import {
  aplicarComplemento,
  completarDatosVentas,
  leerClienteDto,
  existenteComplementable,
  hashContenido,
  insertarVentas,
  leerExistentes,
  prepararFilaVenta,
  type Alcance,
  type ContappDb,
  type FilaComplementable,
  type Tx,
  type VentaNueva,
} from "@contapp/db";
import {
  claveNormalizada,
  LAYOUT_VENTAS_PROVISIONAL,
  notaEquivalente,
  planificarComplemento,
  validarFilaVenta,
  type ErrorFilaVenta,
  type FilaVentaValida,
} from "@contapp/domain";
import {
  detectarFormato,
  esSireEnOtraCodificacion,
  ErrorArchivoDemasiadoGrande,
  ErrorDatosSire,
  ErrorPortalSire,
  leerTxt,
  mapearVentas,
  txtParaImportar,
  type FilaVentaSire,
  type FormatoArchivoSire,
} from "@contapp/sire-archivo";
import type {
  MotivoAdvertenciaVenta,
  MotivoFilaVenta,
  PropuestaVentasDto,
  VistaPreviaVentas,
} from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { AccesoError } from "../acceso/errores.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { leerCsvTabla } from "../importacion/lector-csv.js";
import { leerXlsxTabla } from "../importacion/lector-xlsx.js";
import { columnasDePerfil, type FilaTabla, type PerfilTabla } from "../importacion/tabla.js";
import { ErrorArchivo, LIMITES_VENTAS } from "../importacion/tipos.js";
import { aPropuestaDto, exigirCliente, exigirEscrituraVentas, montosDe, periodoDe } from "./apoyo.js";
import { VentasError } from "./errores.js";

/** Columnas del layout provisional de 009/013 (D6, D14b): sus nombres son los campos de `FilaVentaSire`. */
const PERFIL_VENTAS: PerfilTabla<string> = {
  limites: LIMITES_VENTAS,
  columnas: columnasDePerfil(LAYOUT_VENTAS_PROVISIONAL.columnas.map((c) => c.nombre)),
  obligatorias: LAYOUT_VENTAS_PROVISIONAL.columnas.filter((c) => c.obligatoria).map((c) => c.nombre),
};

/** Códigos de `validarFilaVenta` (MAYÚSCULAS) → lista cerrada de motivos de `shared`. */
const MOTIVO: Readonly<Record<string, MotivoFilaVenta>> = {
  CAMPO_OBLIGATORIO: "campo_obligatorio",
  FILA_INVALIDA: "campo_obligatorio",
  TIPO_INVALIDO: "tipo_invalido",
  SERIE_INVALIDA: "serie_invalida",
  NUMERO_INVALIDO: "numero_invalido",
  FECHA_INVALIDA: "fecha_invalida",
  MONEDA_INVALIDA: "moneda_invalida",
  TIPO_CAMBIO_INVALIDO: "tipo_cambio_invalido",
  TIPO_CAMBIO_SOLO_EN_USD: "tipo_cambio_invalido",
  DOCUMENTO_INVALIDO: "documento_invalido",
  TIPO_DOCUMENTO_INVALIDO: "tipo_documento_invalido",
  MONTO_INVALIDO: "monto_invalido",
};

/**
 * Una celda que una hoja de cálculo evaluaría: empieza (tras espacios) por `=` o `@`, por `+` o `-` sin ser un número
 * (o el «-» solo del consumidor final), o trae un carácter de control. Las notas de crédito en negativo no lo son.
 */
function esPeligrosa(celda: string): boolean {
  if (/[\u0000-\u001f\u007f]/u.test(celda)) return true;
  const t = celda.replace(/^[\s﻿]+/u, "");
  if (t === "") return false;
  if (t.startsWith("=") || t.startsWith("@")) return true;
  if (t.startsWith("+") || t.startsWith("-")) return !/^(?:-|[+-]\d+(?:\.\d+)?)$/.test(t.trimEnd());
  return false;
}

/** Motivos de una fila inválida, sin repetir y en el orden en que se encontraron. */
function motivosDe(errores: readonly ErrorFilaVenta[]): MotivoFilaVenta[] {
  return [...new Set(errores.map((e) => MOTIVO[e.codigo] ?? "campo_obligatorio"))];
}

interface FilaEvaluada {
  n: number;
  motivos: MotivoFilaVenta[];
  /** Presente solo si la fila es válida. */
  fila?: FilaVentaValida;
  /** D22: avisos que no bloquean, en orden fijo; vacío en una fila con error (no se evalúa). */
  advertencias: MotivoAdvertenciaVenta[];
  /** Lo del archivo real que `validarFilaVenta` no devuelve; solo en una fila válida. */
  delSire?: DatosDelSire;
}

/**
 * Lo que se guarda tal como lo dejó el mapeo del archivo real, ya validado por él: los datos para SUNAT (043) y FOB y gratuitas (060a,
 * informativos: no suman ni se comparan). El layout provisional no los trae.
 */
type DatosDelSire = Pick<FilaVentaSire, "datosOficiales" | "valorFob" | "opGratuitas">;

/** D22: `descuadre` si el total no cuadra y `tipo_cambio_requerido` si es USD sin tipo de cambio (orden fijo). */
function advertenciasDe(fila: FilaVentaValida, cuadra: boolean): MotivoAdvertenciaVenta[] {
  const a: MotivoAdvertenciaVenta[] = [];
  if (!cuadra) a.push("descuadre");
  if (fila.moneda === "USD" && fila.tipoCambio === undefined) a.push("tipo_cambio_requerido");
  return a;
}

/**
 * Evalúa una fila del archivo: una celda peligrosa la descarta sin más; si no, la juzga `validarFilaVenta` (dominio). Los montos del archivo
 * real (`delSire`) no pasan por la revisión de celdas: el mapeo ya los dejó como decimales canónicos.
 */
function evaluar(f: FilaTabla<string>, delSire?: FilaVentaSire): FilaEvaluada {
  const peligrosa: FilaEvaluada = { n: f.n, motivos: ["celda_peligrosa"], advertencias: [] };
  if (f.formulas.length > 0) return peligrosa;
  const cruda: Record<string, string> = delSire === undefined ? {} : { ...montosDe(delSire) };
  for (const campo of Object.keys(f.valores)) {
    const celda = f.valores[campo]!;
    if (esPeligrosa(celda)) return peligrosa;
    const v = celda.trim();
    if (v !== "") cruda[campo] = v;
  }
  // La serie se guarda en mayúsculas, como la de una venta agregada a mano, para no crear una serie aparte (D7).
  if (cruda["serie"] !== undefined) cruda["serie"] = cruda["serie"].toUpperCase();
  const r = validarFilaVenta(cruda);
  return r.ok
    ? {
        n: f.n,
        motivos: [],
        fila: r.fila,
        advertencias: advertenciasDe(r.fila, r.cuadra),
        ...(delSire === undefined ? {} : { delSire }),
      }
    : { n: f.n, motivos: motivosDe(r.errores), advertencias: [] };
}

/** Un `.xlsx` es un zip (`PK`); lo demás se lee como texto (`.csv`/`.txt` con `,` o `;`). */
const esZip = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b;

/**
 * Archivo real del SIRE (044): el TXT del RVIE, el de compras (se rechaza al leerlo: `columnas_faltantes`), el ZIP con un TXT,
 * un ZIP que no es un `.xlsx` (truncado o ilegible: `archivo_invalido`) o un TXT del SIRE que no es UTF-8 (H-044-1-5: el lector lo
 * rechaza con `archivo_invalido` en todo entorno, en vez de caer en `layout_no_oficial`). Lo demás es el layout provisional de 013.
 */
function esFormatoReal(formato: FormatoArchivoSire, cuerpo: Uint8Array): boolean {
  if (formato === "sire-ventas" || formato === "sire-compras" || formato === "zip-sire") return true;
  if (esZip(cuerpo)) return formato !== "xlsx";
  return esSireEnOtraCodificacion(cuerpo);
}

/** Error del lector → código de ventas; el mensaje nunca lleva el contenido de una celda. */
function errorDeArchivo(e: ErrorArchivo): VentasError {
  return new VentasError(e.codigo === "demasiadas_filas" ? "propuesta_demasiado_grande" : e.codigo);
}

/** Error del lector del SIRE (041) → código de ventas (plan 044, «Contratos»); nunca copia datos del archivo. */
function errorDeSire(e: ErrorDatosSire | ErrorPortalSire): VentasError {
  if (e instanceof ErrorDatosSire) {
    if (e.detalle === "respuesta_ajena") return new VentasError("archivo_ajeno");
    if (e.detalle === "fila_invalida") return new VentasError("filas_con_errores");
    if (e.detalle === "columna_no_soportada") return new VentasError("columna_sin_equivalente");
    if (e.detalle === "rango_no_soportado") return new VentasError("rango_no_soportado");
    return new VentasError("archivo_invalido");
  }
  return new VentasError(e.detalle === "encabezado" ? "columnas_faltantes" : "archivo_invalido");
}

/** Las celdas de una fila del SIRE que no son montos, como las del layout provisional, para pasar por la misma revisión. */
function aFilaTabla(f: FilaVentaSire, n: number): FilaTabla<string> {
  return {
    n,
    formulas: [],
    valores: {
      tipo: f.tipo,
      serie: f.serie,
      numero: f.numero,
      tipoDocContraparte: f.tipoDocContraparte ?? "",
      docContraparte: f.docContraparte,
      fechaEmision: f.fechaEmision,
      moneda: f.moneda,
      tipoCambio: f.tipoCambio ?? "",
    },
  };
}

/** Formato real: `mapearVentas(leerTxt(bytes), { ruc, periodo })` con el RUC del cliente y el periodo de la ruta. */
function leerArchivoReal(cuerpo: Uint8Array, esperado: { ruc: string; periodo: string }): FilaEvaluada[] {
  try {
    // Lo mismo que la importación de compras (R-1, R-3): ZIP con tope descomprimido de 16 MiB, otra codificación rechazada y tope de
    // filas y celdas sobre los bytes, todo en `txtParaImportar` de `sire-archivo`.
    const txt = txtParaImportar(cuerpo, LIMITES_VENTAS.maxFilas);
    return mapearVentas(leerTxt(txt), esperado).map((f, i) => evaluar(aFilaTabla(f, i + 2), f));
  } catch (e) {
    if (e instanceof ErrorArchivoDemasiadoGrande) throw new VentasError("propuesta_demasiado_grande");
    if (e instanceof ErrorDatosSire || e instanceof ErrorPortalSire) throw errorDeSire(e);
    throw e;
  }
}

/** El archivo llega crudo (`Buffer`, analizado en `crearApp`); cualquier otro cuerpo no es un archivo. */
function leerArchivoProvisional(cuerpo: unknown): FilaEvaluada[] {
  if (!(cuerpo instanceof Uint8Array)) throw new VentasError("archivo_invalido");
  try {
    const filas = esZip(cuerpo) ? leerXlsxTabla(cuerpo, PERFIL_VENTAS) : leerCsvTabla(cuerpo, PERFIL_VENTAS);
    return filas.map((f) => evaluar(f));
  } catch (e) {
    if (e instanceof ErrorArchivo) throw errorDeArchivo(e);
    throw e;
  }
}

/**
 * El layout provisional solo se acepta con `NODE_ENV` exactamente `development` o `test` (D20, falla cerrado): con
 * `production`, `prod`, `staging`, vacío o sin definir responde `layout_no_oficial`. Se lee en cada petición y jamás de
 * la petición; va después de la autorización (guards) y antes de leer el archivo. El formato real del SIRE (044) no pasa por
 * aquí: se acepta en todo entorno.
 */
function exigirLayoutOficial(): void {
  const entorno = process.env["NODE_ENV"];
  if (LAYOUT_VENTAS_PROVISIONAL.oficial) return;
  if (entorno !== "development" && entorno !== "test") throw new VentasError("layout_no_oficial");
}

/** Qué se va a leer: el formato real (con el RUC esperado más tarde) o el provisional. */
function clasificar(cuerpo: unknown): "real" | "provisional" {
  const real = cuerpo instanceof Uint8Array && esFormatoReal(detectarFormato(cuerpo), cuerpo);
  if (!real) exigirLayoutOficial();
  return real ? "real" : "provisional";
}

/** Lee el archivo según su formato; para el real, el RUC esperado es el del cliente y el periodo el de la ruta. */
function leerArchivo(uso: "real" | "provisional", cuerpo: unknown, ruc: string, periodo: string): FilaEvaluada[] {
  return uso === "provisional" ? leerArchivoProvisional(cuerpo) : leerArchivoReal(cuerpo as Uint8Array, { ruc, periodo });
}

/** Cliente del alcance y, solo con el formato real, su RUC (lo que el archivo debe traer en cada fila). */
async function exigirClienteYRuc(
  tx: Tx,
  clienteId: string,
  alcance: Alcance,
  escritura: boolean,
  uso: "real" | "provisional",
): Promise<string> {
  await exigirCliente(tx, clienteId, alcance, escritura);
  if (uso === "provisional") return "";
  const cliente = await leerClienteDto(tx, clienteId);
  if (cliente === null) throw new AccesoError("no_encontrado");
  return cliente.ruc;
}

/**
 * Importación de la propuesta de ventas desde `.xlsx`/`.csv`/`.txt` con el layout provisional (RF-051; spec 013, D3, D6, D10,
 * D16, D18). El archivo vive solo en memoria: ni a disco ni a logs ni en la respuesta. No pasa por la cola ni toca SUNAT.
 * `vistaPrevia` no escribe nada; `confirmar` revalida todo y aplica el mismo complemento que la descarga
 * (`aplicarComplemento` de `packages/db`), todo o nada.
 */
@Injectable()
export class ImportarPropuestaService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  async vistaPrevia(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<VistaPreviaVentas> {
    const periodo = periodoDe(periodoCrudo);
    const uso = clasificar(cuerpo);
    const ruc = await this.db.withTenant(contextoDe(sesion), (tx) => exigirClienteYRuc(tx, clienteId, alcance, false, uso));
    const filas = leerArchivo(uso, cuerpo, ruc, periodo);
    const validas = filas.filter((f) => f.fila !== undefined).length;
    return {
      filas: filas.map((f) => ({
        n: f.n,
        estado: f.fila === undefined ? "error" : "valida",
        motivos: f.motivos,
        advertencias: f.advertencias,
      })),
      validas,
      conError: filas.length - validas,
      conAdvertencia: filas.filter((f) => f.advertencias.length > 0).length,
    };
  }

  async confirmar(
    sesion: SesionResuelta,
    alcance: Alcance,
    permisos: ReadonlySet<string>,
    clienteId: string,
    periodoCrudo: string,
    cuerpo: unknown,
  ): Promise<{ propuesta: PropuestaVentasDto }> {
    const periodo = periodoDe(periodoCrudo);
    const uso = clasificar(cuerpo);
    const ctx = contextoDe(sesion);
    // Un cliente archivado se rechaza antes de leer el archivo; la transacción de abajo lo repite al escribir.
    const ruc = await this.db.withTenant(ctx, (tx) => exigirClienteYRuc(tx, clienteId, alcance, true, uso));
    const evaluadas = leerArchivo(uso, cuerpo, ruc, periodo);
    // Todo o nada (D3): una fila con error, o con una fórmula, y no se guarda nada ni el encabezado.
    if (evaluadas.some((f) => f.fila === undefined)) throw new VentasError("filas_con_errores");

    const filas = evaluadas.map((e) => {
      const f = e.fila as FilaVentaValida;
      return {
        // Spec 043: el nombre del cliente, el vencimiento y el documento modificado del archivo real van solo a `datos`; la
        // comparación con lo guardado (D16) y el hash del contenido no los miran.
        // 060a: FOB y gratuitas, también; sin dato en el archivo quedan en NULL.
        ...prepararFilaVenta(
          {
            ...f,
            valorFob: e.delSire?.valorFob ?? null,
            opGratuitas: e.delSire?.opGratuitas ?? null,
            ...(e.delSire?.datosOficiales === undefined ? {} : { datosOficiales: e.delSire.datosOficiales }),
          },
          claveNormalizada(f.tipo, f.serie, f.numero),
        ),
        tipo: f.tipo,
        serie: f.serie,
        numero: f.numero,
      };
    });
    const hash = hashContenido("ventas", periodo, filas);

    const propuesta = await this.db.withTenant(ctx, async (tx) => {
      // Cliente, advisory del libro y estado del periodo (012b D5, P-9): con `generado` 409 `periodo_generado`; con `revisado`
      // solo `sire.aprobar_generar`. `aplicarComplemento` vuelve a tomar el advisory (ya es nuestro) y no cambia el orden.
      await exigirEscrituraVentas(tx, alcance, permisos, clienteId, periodo);
      const aplicado = await aplicarComplemento<FilaComplementable<VentaNueva>, typeof tx>(tx, {
        clienteId,
        periodo,
        libro: "ventas",
        fuente: "importacion",
        hash,
        usuarioId: ctx.userId,
        trabajoId: null,
        filas,
        leerExistentes: async (x) => (await leerExistentes(x, clienteId, periodo)).map(existenteComplementable),
        // 060a (R-3): una nota de periodo anterior vale lo mismo en base que en descuentos.
        planificar: (existentes, recibidas) => planificarComplemento(existentes, recibidas, notaEquivalente(periodo)),
        insertar: (x, propuestaId, nuevas) =>
          insertarVentas(
            x,
            { clienteId, periodo, propuestaId },
            nuevas.map((n) => n.datos),
          ),
        // Spec 043 (R-8): las filas «iguales» ganan los datos para SUNAT que tenían en NULL (sin pisar ni tocar montos).
        completar: async (x, iguales) => {
          await completarDatosVentas(
            x,
            { clienteId, periodo },
            iguales.map((n) => ({ clave: n.clave, ...(n.datos.datosOficiales === undefined ? {} : { datosOficiales: n.datos.datosOficiales }) })),
          );
        },
      });
      return aplicado.propuesta;
    });
    return { propuesta: aPropuestaDto(propuesta) };
  }
}
