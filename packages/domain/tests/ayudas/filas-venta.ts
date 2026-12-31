// Ayudas de prueba de 012b (T1): filas de ventas y compras leídas, solo con la API pública. No es producción.
// Las cifras de la boleta 291 y de las series salen de fixtures/sire/20700000002-ventas-202610.json (copia en ventas.ts).
import { Money } from "../../src/index";
import { COLUMNAS_VENTA } from "../../src/ventas/columnas";
import type {
  CabeceraTxt,
  ColumnaVenta,
  CompraLeidaPlana,
  FilaReemplazoVenta,
  Moneda,
  VentaLeidaPlana,
} from "../../src/index";
import { FIXTURE_VENTAS_202610 } from "./ventas";

export const CABECERA_VENTAS: CabeceraTxt = { rucDeclarante: "20700000002", periodo: "202610", libro: "ventas" };

/** Spec 060: los cinco componentes nuevos y sus ceros (descuentos, exportación e IVAP). */
export type ColumnaNueva = "descuentoBase" | "descuentoIgv" | "exportacion" | "baseIvap" | "ivap";
export type MontosNuevos = Record<ColumnaNueva, string>;
export const COLUMNAS_NUEVAS: readonly ColumnaNueva[] = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"];
export const NUEVAS_EN_CERO: MontosNuevos = { descuentoBase: "0.00", descuentoIgv: "0.00", exportacion: "0.00", baseIvap: "0.00", ivap: "0.00" };

type Parcial = Partial<Record<Exclude<ColumnaVenta, "total"> | ColumnaNueva, string>> & { total?: string };

/**
 * Montos de una venta: `total` = Σ de los componentes salvo que se dé (así se arma una descuadrada). Las columnas son las
 * del dominio más las que se den (060: mientras el dominio no conozca las nuevas, darlas hace fallar la prueba).
 */
export function montosVenta(moneda: Moneda, m: Parcial = { baseGravada: "100.00", igv: "18.00" }): Record<ColumnaVenta, Money> {
  const v = (x: string | undefined): Money => Money.desde(x ?? "0.00", moneda);
  const nombres = new Set<string>(COLUMNAS_VENTA);
  for (const [k, x] of Object.entries(m)) if (x !== undefined) nombres.add(k);
  nombres.delete("total");
  const comp: Record<string, Money> = {};
  for (const n of nombres) comp[n] = v(m[n as keyof Parcial]);
  const total = m.total === undefined ? Money.suma(Object.values(comp), moneda) : v(m.total);
  return { ...comp, total } as Record<ColumnaVenta, Money>;
}

type Sobre = Partial<Omit<FilaReemplazoVenta, "montos">> & {
  /** Moneda del documento (072, corte 2). */
  moneda?: Moneda;
  /** Moneda en que están los montos; por defecto, la de `monedaDeMontosVenta` para la fila (ver abajo). */
  montosEn?: Moneda;
  montos?: Parcial;
};

/** 072 (corte 2): la fila de ventas lleva la moneda del documento; la de los montos va en cada `Money`. */
export type FilaVentaPrueba = FilaReemplazoVenta & { readonly moneda: Moneda };

/**
 * Boleta B001-290 de 100.00 + IGV 18.00 = 118.00 al consumidor final (sin tipo de documento, «-»). Con `moneda: "USD"` y tipo de
 * cambio, los montos de una fila no agregada van en soles, como en `filas-reemplazo` (072, P-1: único sitio de las ayudas que lo
 * supone); sin TC o agregada por confirmar, en dólares. `montosEn` lo fija a mano.
 */
export function filaVenta(over: Sobre = {}): FilaVentaPrueba {
  const { moneda = "PEN", montosEn, montos, ...resto } = over;
  const enQueEstan = moneda === "USD" && resto.estado !== "agregada" && (resto.tipoCambio ?? null) !== null ? "PEN" : moneda;
  return {
    id: "03-B001-290",
    estado: "original",
    comprobante: { tipo: "03", serie: "B001", numero: "290" },
    contraparte: { numero: "-" },
    fechaEmision: "2026-10-03",
    montos: montosVenta(montosEn ?? enQueEstan, montos),
    moneda,
    tipoCambio: null,
    ...resto,
  };
}

/** Venta con id y número propios (`tipo`, `serie` y `numero` del comprobante; el id sale de ellos). */
export function ventaNum(tipo: string, serie: string, numero: string, over: Sobre = {}): FilaVentaPrueba {
  return filaVenta({ id: `${tipo}-${serie}-${numero}`, comprobante: { tipo, serie, numero }, ...over });
}

/** Las 11 filas del fixture de ventas como `FilaReemplazoVenta` originales; fecha y contraparte genéricas. */
export function filasFixtureVentas(): FilaVentaPrueba[] {
  return FIXTURE_VENTAS_202610.map((f) =>
    ventaNum(f.tipo, f.serie, f.numero, {
      moneda: f.moneda,
      tipoCambio: f.tipoCambio,
      montos: {
        baseGravada: f.baseGravada,
        igv: f.igv,
        exonerada: f.exonerada,
        inafecta: f.inafecta,
        isc: f.isc,
        icbper: f.icbper,
        otros: f.otros,
        total: f.total,
      },
    }),
  );
}

export const comoExcluida = (f: FilaReemplazoVenta): FilaReemplazoVenta => ({ ...f, estado: "excluida" });

/** 072 (corte 2): `packages/db` entrega además la marca de los montos (`venta.moneda_montos` o la de la versión). */
export type VentaLeidaPrueba = VentaLeidaPlana & { readonly monedaMontos: "PEN" | null };

/**
 * Venta tal como la entrega `packages/db` (cadenas), cuadrada y del SIRE. 060: con las cinco columnas nuevas en 0.00.
 * 072: sin marca, como la fila del SIRE (la inserción no la escribe).
 */
export function ventaLeida(
  over: Partial<VentaLeidaPlana> & Partial<MontosNuevos> & { readonly monedaMontos?: "PEN" | null } = {},
): VentaLeidaPrueba {
  return {
    ...NUEVAS_EN_CERO,
    id: "v1",
    origen: "sire",
    tipo: "03",
    serie: "B001",
    numero: "290",
    fecha: "2026-10-03",
    tipoDocContraparte: "",
    docContraparte: "-",
    moneda: "PEN",
    monedaMontos: null,
    tipoCambio: null,
    baseGravada: "100.00",
    igv: "18.00",
    exonerada: "0.00",
    inafecta: "0.00",
    isc: "0.00",
    icbper: "0.00",
    otros: "0.00",
    total: "118.00",
    excluida: false,
    ...over,
  };
}

/** Compra tal como la entrega `packages/db` (cadenas), F001-123 de 100.00 + IGV 18.00, versión 1 del SIRE. */
export function compraLeida(over: Partial<CompraLeidaPlana> = {}): CompraLeidaPlana {
  return {
    id: "c1",
    origen: "sire",
    tipoDoc: "01",
    serie: "F001",
    numero: "123",
    docTipo: "6",
    docNumero: "20701000260",
    razonSocial: "PROVEEDOR DE PRUEBA SAC",
    fecha: "2026-10-05",
    moneda: "PEN",
    monedaMontos: null,
    tipoCambio: null,
    version: 1,
    excluida: false,
    montos: {
      biDg: "100.00",
      igvDg: "18.00",
      biDgng: "0.00",
      igvDgng: "0.00",
      biDng: "0.00",
      igvDng: "0.00",
      noGravado: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otrosTributos: "0.00",
      total: "118.00",
    },
    ...over,
  };
}

/** Texto sin sustitutos sueltos. */
export const bienFormado = (s: string): boolean => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
