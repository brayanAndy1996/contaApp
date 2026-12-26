import { fechaHoraLima } from "../lib/fechas";
import { rutaSesion, yoDe } from "./acceso";
import { BASE, CLIENTE_ID, PERIODO } from "./ventas";
import { instalarFetchFalso, type FetchFalso, type Manejador } from "./soporte";
import { uuidDe } from "./compras";

// Soporte de las pruebas de 035 · cruce de ventas con los emitidos en SOL (T6, rojo). Es el CONTRATO que fija el frontend para T12:
//  - Textos visibles (`MENSAJES_CRUCE`): T12 los define en `lib/cruce-ventas.ts` con estos mismos textos (como 026 con
//    `pruebas/prorrata.ts` y `lib/prorrata.ts`). Los de 013 (`MENSAJES_VENTAS`) y 011 (`MENSAJES_CREDENCIALES`) no se repiten.
//  - Rutas del plan 035 (Contratos: API): `…/periodos/:periodo/ventas/cruce-sol` (GET y POST), bajo `/api`.
//  - Datos de prueba como objetos planos con la forma de `CruceVentasDto` y `EmitidoDto` (plan, Contratos: API; los fija
//    `packages/shared/src/ventas/cruce.spec.ts` de T1). No importan esquemas nuevos de `@contapp/shared`.
// Formatos que T12 debe respetar:
//  - Cada emitido se muestra como texto: «SERIE-NUMERO» (número tal como llega, sin ceros añadidos ni quitados), fecha de emisión,
//    nombre del receptor y total (cadena del servidor tal cual, con punto decimal y signo, «-118.00»).
//  - Faltantes y anulados van en listas distintas (`role=list` con nombre `listaFaltantes` y `listaAnulados`, un `listitem` por emitido).
//  - «Agregar» (nombre accesible exacto) solo existe en los faltantes y solo con `puedeAgregar`.
//  - Prellenado (plan, Frontend): componentes `null` → «0.00»; tipo de documento nulo → vacío; `tipoCambio` solo con USD.
// Solo datos de prueba; los nombres hostiles son de ejemplo.

export { BASE, CLIENTE_ID, PERIODO };
export const RUTA_CRUCE = `${BASE}/cruce-sol`;
export const RUTA_LEER_CRUCE = `GET ${RUTA_CRUCE}`;
export const RUTA_CRUZAR = `POST ${RUTA_CRUCE}`;
export const RUTA_AGREGAR = `POST ${BASE}`;

export const TIPO_TRABAJO_CRUCE = "sol.ventas.cruzar";
export const TRABAJO_CRUCE_ID = uuidDe(35, 900);
export const EJECUTADO_EN = "2026-11-29T15:00:00.000Z";
export const EJECUTADO_EN_LIMA = fechaHoraLima(EJECUTADO_EN);

/** Permisos: `sire.descargar` cruza; `sire.clasificar` agrega (013). */
export const PERMISOS_CRUCE = ["clientes.ver", "sire.descargar", "sire.clasificar"];

/** Textos visibles de la tarjeta (T12 los define en `lib/cruce-ventas.ts`). */
export const MENSAJES_CRUCE = {
  titulo: "Cruce con SOL",
  cruzar: "Cruzar con SOL",
  agregar: "Agregar",
  sinCruce: "Aún no se cruzó este periodo con SOL.",
  /** Con espacios normalizados: la hora de Lima trae un espacio fino (U+202F). */
  ultimoCruce: (iso: string) => `Último cruce: ${fechaHoraLima(iso)}`.replace(/\s+/g, " "),
  cruzando: "Cruzando con SOL…",
  cruceFallido: "No se pudo cruzar con SOL. Inténtalo de nuevo.",
  errorCarga: "No se pudo cargar el cruce con SOL. Inténtalo de nuevo.",
  todoEnPropuesta: "Todo lo emitido en SOL está en la propuesta",
  listaFaltantes: "Emitidos en SOL que faltan en la propuesta",
  listaAnulados: "Anulados en SOL",
  sinAnulados: "No hay comprobantes anulados en SOL.",
  /** Cuando SOL no da un componente, el formulario lo prellena en «0.00» y el contador lo completa. */
  componenteVacio: "0.00",
} as const;

export interface EmitidoPrueba {
  clave: string;
  tipo: string;
  serie: string;
  numero: string;
  fechaEmision: string;
  tipoDocReceptor: string | null;
  docReceptor: string;
  nombreReceptor: string | null;
  moneda: "PEN" | "USD";
  tipoCambio: string | null;
  baseGravada: string | null;
  igv: string | null;
  exonerada: string | null;
  inafecta: string | null;
  isc: string | null;
  icbper: string | null;
  otros: string | null;
  total: string;
  estado: "vigente" | "anulado";
  fuente: "portal" | "sistema_propio";
}

/** B001-291, la boleta del caso real: 100.00 + 18.00 = 118.00, SOL da todos los componentes. */
export const E291: EmitidoPrueba = {
  clave: "03|B001|291",
  tipo: "03",
  serie: "B001",
  numero: "291",
  fechaEmision: "2026-10-12",
  tipoDocReceptor: "1",
  docReceptor: "12345678",
  nombreReceptor: "Rosa Quispe",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  estado: "vigente",
  fuente: "portal",
};

/** Nota de crédito 07: montos en negativo (010 D6); SOL no da exonerada, inafecta, ISC, ICBPER ni otros. */
export const E_NC: EmitidoPrueba = {
  clave: "07|FC01|7",
  tipo: "07",
  serie: "FC01",
  numero: "7",
  fechaEmision: "2026-10-20",
  tipoDocReceptor: "6",
  docReceptor: "20100000001",
  nombreReceptor: "Comercial Andina SAC",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "-100.00",
  igv: "-18.00",
  exonerada: null,
  inafecta: null,
  isc: null,
  icbper: null,
  otros: null,
  total: "-118.00",
  estado: "vigente",
  fuente: "sistema_propio",
};

/** Factura USD con tipo de cambio de 3 decimales (redondeo USD, CA-5). */
export const E_USD: EmitidoPrueba = {
  clave: "01|F001|15",
  tipo: "01",
  serie: "F001",
  numero: "15",
  fechaEmision: "2026-10-25",
  tipoDocReceptor: "6",
  docReceptor: "20100000002",
  nombreReceptor: "Exportadora del Sur SAC",
  moneda: "USD",
  tipoCambio: "3.752",
  baseGravada: "1000.00",
  igv: "180.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "1180.00",
  estado: "vigente",
  fuente: "portal",
};

/** Comprobante anulado en SOL: va a la lista informativa, nunca a los faltantes (P-3). */
export const E_ANULADO: EmitidoPrueba = {
  ...E291,
  clave: "01|F001|9",
  tipo: "01",
  serie: "F001",
  numero: "9",
  fechaEmision: "2026-10-03",
  nombreReceptor: "Ferretería Lima SAC",
  total: "59.00",
  baseGravada: "50.00",
  igv: "9.00",
  estado: "anulado",
};

/** Nombre del receptor con HTML: la tarjeta lo muestra como texto, jamás lo interpreta (CA-8). */
export const NOMBRE_HOSTIL = `<script>window.__xss=1</script>`;
export const E_HOSTIL: EmitidoPrueba = { ...E291, clave: "03|B001|293", numero: "293", nombreReceptor: NOMBRE_HOSTIL };

export type CrucePrueba =
  | { estado: "sin_cruce" }
  | {
      estado: "listo";
      ejecutadoEn: string;
      conteos: { emitidos: number; vigentes: number; anulados: number; faltantes: number };
      faltantes: EmitidoPrueba[];
      anulados: EmitidoPrueba[];
      /** 059a (P-4): emitidos vigentes de una venta excluida; `conteos` no cambia. */
      excluidas: EmitidoPrueba[];
    };

export const SIN_CRUCE: CrucePrueba = { estado: "sin_cruce" };

/** Cruce `listo` con los conteos coherentes con las listas (`emitidos` = todo lo leído de SOL). */
export function cruceDe(
  faltantes: EmitidoPrueba[],
  anulados: EmitidoPrueba[] = [],
  ejecutadoEn = EJECUTADO_EN,
  excluidas: EmitidoPrueba[] = [],
): CrucePrueba {
  return {
    estado: "listo",
    ejecutadoEn,
    conteos: {
      emitidos: faltantes.length + anulados.length + 2,
      vigentes: faltantes.length + 2,
      anulados: anulados.length,
      faltantes: faltantes.length,
    },
    faltantes,
    anulados,
    excluidas,
  };
}

/** Venta creada por el POST de 013 (el cuerpo mínimo que la tarjeta necesita: el 201 con la venta). */
export const VENTA_CREADA = { id: uuidDe(35, 1), origen: "manual" };

export interface OpcionesCruce {
  /** Un cruce fijo o una función del número de lectura (1.ª, 2.ª…): cambia tras cruzar o agregar. */
  cruce?: CrucePrueba | ((vez: number) => CrucePrueba);
  permisos?: string[];
  extra?: Record<string, Manejador>;
}

/** `fetch` simulado de las rutas de 035: sesión, permisos y la lectura. POST de cruce y de agregar los declara cada prueba en `extra`. */
export function instalarFetchCruce(o: OpcionesCruce = {}): FetchFalso {
  const cruce = o.cruce ?? SIN_CRUCE;
  return instalarFetchFalso({
    ...rutaSesion(),
    "GET /api/acceso/yo": { status: 200, cuerpo: yoDe("contador", o.permisos ?? PERMISOS_CRUCE) },
    [RUTA_LEER_CRUCE]: (_llamada, vez) => ({
      status: 200,
      cuerpo: typeof cruce === "function" ? cruce(vez) : cruce,
    }),
    ...o.extra,
  });
}
