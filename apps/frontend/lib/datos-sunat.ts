import {
  datosOficialesCompraEdicionSchema,
  datosOficialesCompraSchema,
  datosOficialesVentaSchema,
  ventaDatosSunatSchema,
  type DatosOficialesCompra,
  type DatosOficialesCompraEdicion,
  type DatosOficialesVenta,
  type DatosOficialesVentaEdicion,
} from "@contapp/shared";
import { esMayorOIgual } from "./montos-compras";

// Sección «Datos para SUNAT» (spec 043, T6; R-3, R-4 con C-2 a C-4). Estado puro del formulario: qué campos pide cada tipo de comprobante
// (solo para MOSTRARLOS u ocultarlos; el servidor prevalida y manda) y cómo se arma el `datosOficiales` del alta y de la edición con los
// esquemas zod de `@contapp/shared`. Todo es texto: fechas AAAA-MM-DD y el año de la DAM como cadena de 4 dígitos; ningún `number`.

export type LibroDatos = "compras" | "ventas";

export interface ValoresDatosSunat {
  fechaVencimiento: string;
  damAnio: string;
  modFecha: string;
  modTipo: string;
  modSerie: string;
  modNumero: string;
  modDam: string;
  nombreContraparte: string;
}

export const VALORES_DATOS_VACIOS: ValoresDatosSunat = {
  fechaVencimiento: "",
  damAnio: "",
  modFecha: "",
  modTipo: "",
  modSerie: "",
  modNumero: "",
  modDam: "",
  nombreContraparte: "",
};

export type CampoDatos = keyof ValoresDatosSunat;

export const MENSAJES_DATOS_SUNAT = {
  titulo: "Datos para SUNAT",
  ayuda: "Los pide el formato oficial de importación del SIRE según el tipo de comprobante. Si faltan, el previo del archivo lo advierte.",
  sinCampos: "Este tipo de comprobante no pide datos adicionales para SUNAT.",
  campos: {
    fechaVencimiento: "Fecha de vencimiento o pago",
    damAnio: "Año de emisión de la DAM o DSI",
    modFecha: "Fecha del documento modificado",
    modTipo: "Tipo del documento modificado",
    modSerie: "Serie del documento modificado",
    modNumero: "Número del documento modificado",
    modDam: "Código de la dependencia aduanera (DAM)",
    nombreContraparte: "Nombre o razón social del cliente",
    car: "CAR (código de archivo de registro)",
  },
  tituloDocumentoModificado: "Documento que modifica",
  carSoloLectura: "Lo asigna SUNAT al descargar la propuesta: no se edita.",
  sinCar: "Sin CAR",
  nombreClienteObligatorio: "Obligatorio en facturas y en boletas de S/ 700.00 o más, salvo en exportaciones.",
  nombreClienteFaltante: "Falta el nombre del cliente: este comprobante lo exige y, sin él, el previo del archivo lo marcará.",
  nombreClienteInvalido:
    "El nombre del cliente no es válido: no puede quedar solo en espacios ni llevar «|», «/» o «\\», y se limita a letras, números y signos comunes (hasta 200 caracteres).",
  modificadoIncompleto: "Completa fecha, tipo, serie y número del documento modificado, o déjalos todos vacíos.",
  datosInvalidos: "Revisa los datos para SUNAT:",
  // Edición de una compra
  editarDatos: "Editar datos para SUNAT",
  /** Texto del botón en la fila de ventas; el nombre accesible es «Editar datos para SUNAT {comprobante}». */
  editarDatosCorto: "Datos SUNAT",
  tituloEdicion: (comprobante: string) => `Datos para SUNAT de ${comprobante}`,
  guardar: "Guardar",
  cancelar: "Cancelar",
  sinCambios: "No hay cambios que guardar.",
  borrarAyuda: "Vaciar un dato lo borra de la compra.",
  borrarAyudaVenta: "Vaciar un dato lo borra de la venta.",
  guardados: "Datos para SUNAT guardados.",
} as const;

const TIPOS_VENCIMIENTO: Record<LibroDatos, ReadonlySet<string>> = {
  compras: new Set(["14", "46", "50", "51", "52", "53", "54"]),
  ventas: new Set(["14"]),
};
const NOTAS = new Set(["07", "08", "87", "88"]);
const DAM = new Set(["50", "51", "52", "53", "54"]);
const MODIFICADO_DAM = new Set(["50", "52"]);

export interface CamposVisibles {
  vencimiento: boolean;
  modificado: boolean;
  damAnio: boolean;
  nombreCliente: boolean;
  car: boolean;
}

/** Qué campos pide el tipo de comprobante en cada libro. Solo oculta o muestra; no valida. */
export function camposVisibles(libro: LibroDatos, tipo: string): CamposVisibles {
  const t = tipo.trim();
  return {
    vencimiento: TIPOS_VENCIMIENTO[libro].has(t),
    modificado: NOTAS.has(t),
    damAnio: libro === "compras" && DAM.has(t),
    nombreCliente: libro === "ventas",
    car: libro === "compras",
  };
}

/** El código de la dependencia aduanera solo va en compras, cuando lo modificado es una DAM (50) o una DSI (52). */
export const pideCodigoDam = (libro: LibroDatos, tipoModificado: string): boolean =>
  libro === "compras" && MODIFICADO_DAM.has(tipoModificado.trim());

/** Valores del formulario a partir de lo que devolvió el servidor (la propiedad no existe si no hay datos). */
export function valoresDesde(datos: DatosOficialesCompra | DatosOficialesVenta | undefined): ValoresDatosSunat {
  const m = datos?.modificado;
  return {
    fechaVencimiento: datos?.fechaVencimiento ?? "",
    damAnio: (datos as DatosOficialesCompra | undefined)?.damAnio ?? "",
    modFecha: m?.fecha ?? "",
    modTipo: m?.tipo ?? "",
    modSerie: m?.serie ?? "",
    modNumero: m?.numero ?? "",
    modDam: (m as { dam?: string } | undefined)?.dam ?? "",
    nombreContraparte: (datos as DatosOficialesVenta | undefined)?.nombreContraparte ?? "",
  };
}

/**
 * Ventas: ¿falta el nombre del cliente que el formato exige? Facturas (01) y boletas 03/12 de S/ 700.00 o más; con exportación mayor
 * que 0 no se exige (spec 060a, R-5). El umbral se mira sobre el total en soles: `moneda` es la de los montos que se pasan
 * (spec 072). Con montos aún en dólares no se marca: lo decide la prevalidación del servidor (CA-5), que dirá
 * `FALTA_NOMBRE_CLIENTE` en el previo.
 */
export function exigeNombreCliente(tipo: string, moneda: string, total: string, exportacion = "0.00"): boolean {
  if (esMayorOIgual(exportacion.trim(), "0.01")) return false;
  const t = tipo.trim();
  if (t === "01") return true;
  return (t === "03" || t === "12") && moneda === "PEN" && esMayorOIgual(total.trim(), "700.00");
}

const ETIQUETA_RUTA: Record<string, string> = {
  fechaVencimiento: MENSAJES_DATOS_SUNAT.campos.fechaVencimiento,
  damAnio: MENSAJES_DATOS_SUNAT.campos.damAnio,
  car: MENSAJES_DATOS_SUNAT.campos.car,
  nombreContraparte: MENSAJES_DATOS_SUNAT.campos.nombreContraparte,
  modificado: MENSAJES_DATOS_SUNAT.tituloDocumentoModificado,
  fecha: MENSAJES_DATOS_SUNAT.campos.modFecha,
  tipo: MENSAJES_DATOS_SUNAT.campos.modTipo,
  serie: MENSAJES_DATOS_SUNAT.campos.modSerie,
  numero: MENSAJES_DATOS_SUNAT.campos.modNumero,
  dam: MENSAJES_DATOS_SUNAT.campos.modDam,
};

/** Campos del formulario que señalan los errores del esquema (por el último tramo de la ruta); solo los que el formulario conoce. */
function camposDeIssues(issues: readonly { path: readonly PropertyKey[] }[]): CampoDatos[] {
  const campos = new Set<CampoDatos>();
  for (const i of issues) {
    if (i.path[i.path.length - 1] === "nombreContraparte") campos.add("nombreContraparte");
  }
  return [...campos];
}

function mensajeDeIssues(issues: readonly { path: readonly PropertyKey[] }[]): string {
  const etiquetas = new Set<string>();
  for (const i of issues) {
    const ultimo = i.path[i.path.length - 1];
    etiquetas.add(ETIQUETA_RUTA[String(ultimo ?? "")] ?? MENSAJES_DATOS_SUNAT.titulo);
  }
  return `${MENSAJES_DATOS_SUNAT.datosInvalidos} ${[...etiquetas].join(", ")}.`;
}

/** `campos`: campos del formulario con error propio (hoy solo el nombre del cliente), para mostrarlo junto al campo. */
export type ResultadoDatos<T> = { ok: true; datos: T } | { ok: false; mensaje: string; campos?: readonly CampoDatos[] };

interface Modificado {
  fecha: string;
  tipo: string;
  serie: string;
  numero: string;
  dam?: string;
}

/**
 * Documento modificado tal como está en pantalla: `null` si no hay nada escrito, `"incompleto"` si falta alguno de los cuatro datos
 * (el esquema lo exige completo) y, si no, el objeto. Con `modDam` solo cuando el tipo modificado es 50 o 52 en compras.
 */
function leerModificado(libro: LibroDatos, v: ValoresDatosSunat): Modificado | null | "incompleto" {
  const base = {
    fecha: v.modFecha.trim(),
    tipo: v.modTipo.trim(),
    serie: v.modSerie.trim().toUpperCase(),
    numero: v.modNumero.trim(),
  };
  const dam = pideCodigoDam(libro, base.tipo) ? v.modDam.trim() : "";
  const escritos = Object.values(base).filter((x) => x !== "").length + (dam !== "" ? 1 : 0);
  if (escritos === 0) return null;
  if (Object.values(base).some((x) => x === "")) return "incompleto";
  return dam === "" ? base : { ...base, dam };
}

/** Lo que ya dice el formulario, solo con los campos que el tipo pide (los ocultos no viajan). */
function visibleComoTexto(libro: LibroDatos, tipo: string, v: ValoresDatosSunat) {
  const c = camposVisibles(libro, tipo);
  return {
    fechaVencimiento: c.vencimiento ? v.fechaVencimiento.trim() : "",
    damAnio: c.damAnio ? v.damAnio.trim() : "",
    // Sin recortar: el esquema de shared lo recorta y rechaza el que queda vacío (solo espacios no es un nombre, H-043-7).
    nombreContraparte: c.nombreCliente ? v.nombreContraparte : "",
    modificado: c.modificado ? leerModificado(libro, v) : null,
  };
}

/**
 * Alta (compras y ventas): `datosOficiales` con los datos escritos y visibles, o `undefined` si no hay ninguno. Lo vacío no viaja.
 * Se valida con el esquema de shared del libro.
 */
export function armarAlta(
  libro: LibroDatos,
  tipo: string,
  v: ValoresDatosSunat,
): ResultadoDatos<DatosOficialesCompra | DatosOficialesVenta | undefined> {
  const t = visibleComoTexto(libro, tipo, v);
  if (t.modificado === "incompleto") return { ok: false, mensaje: MENSAJES_DATOS_SUNAT.modificadoIncompleto };
  const crudo = {
    ...(t.fechaVencimiento !== "" ? { fechaVencimiento: t.fechaVencimiento } : {}),
    ...(libro === "compras" && t.damAnio !== "" ? { damAnio: t.damAnio } : {}),
    ...(libro === "ventas" && t.nombreContraparte !== "" ? { nombreContraparte: t.nombreContraparte } : {}),
    ...(t.modificado !== null ? { modificado: libro === "ventas" ? sinDam(t.modificado) : t.modificado } : {}),
  };
  if (Object.keys(crudo).length === 0) return { ok: true, datos: undefined };
  const analisis = (libro === "compras" ? datosOficialesCompraSchema : datosOficialesVentaSchema).safeParse(crudo);
  if (!analisis.success) {
    return { ok: false, mensaje: mensajeDeIssues(analisis.error.issues), campos: camposDeIssues(analisis.error.issues) };
  }
  return { ok: true, datos: analisis.data };
}

function sinDam(m: Modificado): Omit<Modificado, "dam"> {
  const { fecha, tipo, serie, numero } = m;
  return { fecha, tipo, serie, numero };
}

const iguales = (a: Modificado | null, b: Modificado | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.fecha === b.fecha &&
    a.tipo === b.tipo &&
    a.serie === b.serie &&
    a.numero === b.numero &&
    (a.dam ?? "") === (b.dam ?? ""));

/**
 * Edición de una compra (014): mezcla por dato. Lo que cambió se envía, lo que no cambió no viaja y vaciar un dato que existía envía
 * `null`. El documento modificado se reemplaza entero (o `null` lo borra). Nunca se envía `{}`: sin cambios devuelve `datos: null`.
 * El CAR no se toca (solo lectura) y los campos que el tipo no pide tampoco.
 */
export function armarEdicion(
  tipo: string,
  original: DatosOficialesCompra | undefined,
  v: ValoresDatosSunat,
): ResultadoDatos<DatosOficialesCompraEdicion | null> {
  const t = visibleComoTexto("compras", tipo, v);
  if (t.modificado === "incompleto") return { ok: false, mensaje: MENSAJES_DATOS_SUNAT.modificadoIncompleto };
  const c = camposVisibles("compras", tipo);
  const antes = valoresDesde(original);
  const cambios: Record<string, unknown> = {};

  const dato = (clave: "fechaVencimiento" | "damAnio", visible: boolean, ahora: string) => {
    if (!visible) return;
    const previo = antes[clave];
    if (ahora === previo) return;
    cambios[clave] = ahora === "" ? null : ahora;
  };
  dato("fechaVencimiento", c.vencimiento, t.fechaVencimiento);
  dato("damAnio", c.damAnio, t.damAnio);

  if (c.modificado) {
    const previo = original?.modificado ?? null;
    if (!iguales(t.modificado, previo)) cambios.modificado = t.modificado;
  }
  if (Object.keys(cambios).length === 0) return { ok: true, datos: null };
  const analisis = datosOficialesCompraEdicionSchema.safeParse(cambios);
  if (!analisis.success) return { ok: false, mensaje: mensajeDeIssues(analisis.error.issues) };
  return { ok: true, datos: analisis.data };
}

/**
 * Edición de los datos para SUNAT de una venta (spec 043, T8b y T8; R-8): misma mezcla por dato que la de compras. `null` borra, lo que
 * no cambió no viaja y nunca se envía `{}`. Sin código de aduana. El cuerpo se valida con `ventaDatosSunatSchema` de shared (el mismo del
 * servidor): recorta el nombre y exige latin1 imprimible sin `|`, `/` ni `\`; un nombre solo con espacios es error, no un borrado.
 */
export function armarEdicionVenta(
  tipo: string,
  original: DatosOficialesVenta | undefined,
  v: ValoresDatosSunat,
): ResultadoDatos<DatosOficialesVentaEdicion | null> {
  const t = visibleComoTexto("ventas", tipo, v);
  if (t.modificado === "incompleto") return { ok: false, mensaje: MENSAJES_DATOS_SUNAT.modificadoIncompleto };
  const c = camposVisibles("ventas", tipo);
  const antes = valoresDesde(original);
  const cambios: Record<string, unknown> = {};

  if (c.vencimiento && t.fechaVencimiento !== antes.fechaVencimiento) {
    cambios.fechaVencimiento = t.fechaVencimiento === "" ? null : t.fechaVencimiento;
  }
  if (c.nombreCliente) {
    const nombre = t.nombreContraparte;
    // Vacío de verdad borra; con espacios solamente viaja tal cual para que el esquema lo rechace.
    if (nombre === "" ? antes.nombreContraparte !== "" : nombre.trim() === "" || nombre.trim() !== antes.nombreContraparte) {
      cambios.nombreContraparte = nombre === "" ? null : nombre;
    }
  }
  if (c.modificado) {
    const previo = original?.modificado ?? null;
    if (!iguales(t.modificado, previo)) cambios.modificado = t.modificado === null ? null : sinDam(t.modificado);
  }
  if (Object.keys(cambios).length === 0) return { ok: true, datos: null };
  const analisis = ventaDatosSunatSchema.safeParse({ datosOficiales: cambios });
  if (!analisis.success) {
    return { ok: false, mensaje: mensajeDeIssues(analisis.error.issues), campos: camposDeIssues(analisis.error.issues) };
  }
  return { ok: true, datos: analisis.data.datosOficiales };
}
