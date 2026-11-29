import {
  crearProveedorGlobalSchema,
  editarProveedorGlobalSchema,
  historialCatalogoDtoSchema,
  proveedorGlobalDtoSchema,
  rucCatalogoSchema,
  senalCatalogoDtoSchema,
  type CrearProveedorGlobal,
  type EditarProveedorGlobal,
  type HistorialCatalogoDto,
  type ProveedorGlobalDto,
  type SenalCatalogoDto,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { pedir, type Esquema } from "./reglas";

// Catálogo global de proveedores del super-admin (spec 033, D-3, D-4, D-8; T13). Cliente HTTP, textos y validación de la
// pantalla /admin/catalogo. Sin estudio activo (la sesión no trae `X-Estudio`). Cada edición manda el reemplazo completo con
// la versión de la fila (compare-and-set): un 409 `version_cambiada` vuelve a leer. Las señales llegan ya agregadas por el
// servidor (k-anonimidad): aquí solo se muestran RUC, señal y n. Un código de error nunca se muestra crudo.

export type { HistorialCatalogoDto, ProveedorGlobalDto, SenalCatalogoDto };

export const MENSAJES_CATALOGO = {
  tituloPagina: "Catálogo de proveedores",
  // Enlace de /admin hacia la pantalla (como «Diccionario» y «Planes»).
  enlaceCatalogo: "Catálogo",
  enlaceEstudios: "Estudios",
  cargando: "Cargando…",
  tituloCatalogo: "Proveedores del catálogo",
  tituloSenales: "Señales",
  tituloHistorial: "Historial del proveedor",
  introSenales: "Proveedores que varios estudios ya corrigieron o clasificaron igual. Solo se muestran con suficientes estudios.",
  // Búsqueda
  campoBusqueda: "Buscar proveedor",
  buscar: "Buscar",
  // Formulario (siempre visible)
  campoRuc: "RUC",
  campoRazonSocial: "Razón social",
  campoIsc: "Emisor de ISC",
  campoIcbper: "Emisor de ICBPER",
  campoNota: "Nota",
  agregar: "Agregar proveedor",
  guardarCambios: "Guardar cambios",
  cancelar: "Cancelar",
  // Avisos
  agregado: "Proveedor agregado al catálogo.",
  guardado: "Proveedor actualizado.",
  rucInvalido: "El RUC debe tener 11 dígitos y empezar con 20.",
  razonInvalida: "La razón social admite hasta 200 caracteres.",
  notaInvalida: "La nota admite hasta 500 caracteres.",
  solicitudInvalida: "Revisa los datos del proveedor e inténtalo de nuevo.",
  sinProveedores: "Aún no hay proveedores en el catálogo.",
  sinSenales: "Aún no hay señales con suficientes estudios.",
  sinHistorial: "Este proveedor aún no tiene cambios.",
  errores: {
    ruc_existente: "Ese RUC ya está en el catálogo.",
    version_cambiada: "El proveedor cambió mientras lo editabas. Revisa los datos e inténtalo de nuevo.",
  },
  // Columnas
  columnas: {
    ruc: "RUC",
    razonSocial: "Razón social",
    nota: "Nota",
    marcas: "Marcas",
    estado: "Estado",
    acciones: "Acciones",
    senal: "Señal",
    estudios: "Estudios",
    fecha: "Fecha",
    accion: "Acción",
    antes: "Antes",
    despues: "Después",
  },
  // Estado y marcas de cada fila
  activa: "Activa",
  inactiva: "Inactiva",
  marcaIsc: "ISC",
  marcaIcbper: "ICBPER",
  sinValor: "—",
  si: "Sí",
  no: "No",
  // Botones visibles de cada fila
  textoEditar: "Editar",
  textoDesactivar: "Desactivar",
  textoActivar: "Activar",
  textoHistorial: "Ver historial",
  textoMarcar: "Marcar",
  // Acciones por fila (el RUC desambigua el nombre accesible)
  editar: (ruc: string) => `Editar ${ruc}`,
  desactivar: (ruc: string) => `Desactivar ${ruc}`,
  activar: (ruc: string) => `Activar ${ruc}`,
  verHistorial: (ruc: string) => `Ver historial de ${ruc}`,
  marcar: (ruc: string, senal: string) => `Marcar ${ruc} ${senal}`,
  accion: { creado: "Creado", editado: "Editado", activado: "Activado", desactivado: "Desactivado" },
  // Campos que pueden aparecer en `antes` y `despues` del historial.
  campos: {
    razonSocial: "Razón social",
    emisorIsc: "Emisor de ISC",
    emisorIcbper: "Emisor de ICBPER",
    nota: "Nota",
    activa: "Activa",
  },
} as const;
const M = MENSAJES_CATALOGO;

/** Mensaje visible de un error del catálogo; nunca muestra el código ni el cuerpo del servidor. */
export function mensajeDeErrorCatalogo(status: number, datos: unknown): string {
  const codigo = (datos as { codigo?: unknown } | null)?.codigo;
  if (status === 409 && codigo === "ruc_existente") return M.errores.ruc_existente;
  if (status === 409 && codigo === "version_cambiada") return M.errores.version_cambiada;
  if (status === 400) return M.solicitudInvalida;
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 404) return MENSAJES.noEncontrado;
  return MENSAJES.errorGeneral;
}

// ---------------------------------------------------------------------------------------------
// Formulario (solo comodidad: el servidor vuelve a validar con los mismos esquemas de shared)
// ---------------------------------------------------------------------------------------------

export interface FormularioProveedor {
  ruc: string;
  razonSocial: string;
  emisorIsc: boolean;
  emisorIcbper: boolean;
  nota: string;
}

export const FORMULARIO_PROVEEDOR_VACIO: FormularioProveedor = {
  ruc: "",
  razonSocial: "",
  emisorIsc: false,
  emisorIcbper: false,
  nota: "",
};

/** Valores de un proveedor guardado para editarlo. */
export const formularioDe = (p: ProveedorGlobalDto): FormularioProveedor => ({
  ruc: p.ruc,
  razonSocial: p.razonSocial ?? "",
  emisorIsc: p.emisorIsc,
  emisorIcbper: p.emisorIcbper,
  nota: p.nota ?? "",
});

/** Formulario que prellena una señal: el RUC y, según la regla, la marca de emisor (la decisión es del super-admin). */
export function formularioDeSenal(s: SenalCatalogoDto): FormularioProveedor {
  return {
    ...FORMULARIO_PROVEEDOR_VACIO,
    ruc: s.ruc,
    emisorIsc: s.senal === "R-ISC",
    emisorIcbper: s.senal === "R-ICB",
  };
}

const vacioANulo = (texto: string): string | null => (texto.trim() === "" ? null : texto.trim());

const razonSchema = crearProveedorGlobalSchema.shape.razonSocial;
const notaSchema = crearProveedorGlobalSchema.shape.nota;

type Comprobado<T> = { ok: true; cuerpo: T } | { ok: false; error: string };

/** Textos del formulario ya recortados y validados, o el aviso del primer campo inválido. */
function camposValidos(
  f: FormularioProveedor,
  conRuc: boolean,
): { ok: true; razonSocial: string | null; nota: string | null } | { ok: false; error: string } {
  if (conRuc && !rucCatalogoSchema.safeParse(f.ruc.trim()).success) return { ok: false, error: M.rucInvalido };
  const razonSocial = razonSchema.safeParse(vacioANulo(f.razonSocial));
  if (!razonSocial.success) return { ok: false, error: M.razonInvalida };
  const nota = notaSchema.safeParse(vacioANulo(f.nota));
  if (!nota.success) return { ok: false, error: M.notaInvalida };
  return { ok: true, razonSocial: razonSocial.data ?? null, nota: nota.data ?? null };
}

/** Cuerpo de `POST /plataforma/catalogo`: vacío es `null`. */
export function validarAlta(f: FormularioProveedor): Comprobado<CrearProveedorGlobal> {
  const c = camposValidos(f, true);
  if (!c.ok) return c;
  const cuerpo = {
    ruc: f.ruc.trim(),
    razonSocial: c.razonSocial,
    emisorIsc: f.emisorIsc,
    emisorIcbper: f.emisorIcbper,
    nota: c.nota,
  };
  return crearProveedorGlobalSchema.safeParse(cuerpo).success
    ? { ok: true, cuerpo }
    : { ok: false, error: M.solicitudInvalida };
}

/** Cuerpo de `PUT /plataforma/catalogo/:ruc`: reemplazo completo con la versión de la fila. */
export function validarEdicion(f: FormularioProveedor, activa: boolean, version: number): Comprobado<EditarProveedorGlobal> {
  const c = camposValidos(f, false);
  if (!c.ok) return c;
  const cuerpo = {
    razonSocial: c.razonSocial,
    emisorIsc: f.emisorIsc,
    emisorIcbper: f.emisorIcbper,
    nota: c.nota,
    activa,
    version,
  };
  return editarProveedorGlobalSchema.safeParse(cuerpo).success
    ? { ok: true, cuerpo }
    : { ok: false, error: M.solicitudInvalida };
}

/** Reemplazo completo de una fila guardada con `activa` indicado (activar o desactivar). */
export const cuerpoDeProveedor = (p: ProveedorGlobalDto, activa: boolean): EditarProveedorGlobal => ({
  razonSocial: p.razonSocial,
  emisorIsc: p.emisorIsc,
  emisorIcbper: p.emisorIcbper,
  nota: p.nota,
  activa,
  version: p.version,
});

// ---------------------------------------------------------------------------------------------
// Historial: texto de `antes` y `despues`
// ---------------------------------------------------------------------------------------------

const textoDeValor = (valor: unknown): string => {
  if (valor === null || valor === undefined) return M.sinValor;
  if (typeof valor === "boolean") return valor ? M.si : M.no;
  if (typeof valor === "string" || typeof valor === "number") return String(valor);
  return JSON.stringify(valor);
};

/** «Nota: Bebidas con ISC · Emisor de ISC: Sí». Es texto: quien lo pinta no lo interpreta como HTML. */
export function textoDeCambio(valores: Record<string, unknown> | null): string {
  if (valores === null) return M.sinValor;
  const pares = Object.entries(valores).map(([clave, valor]) => {
    const etiqueta = (M.campos as Record<string, string>)[clave] ?? clave;
    return `${etiqueta}: ${textoDeValor(valor)}`;
  });
  return pares.length === 0 ? M.sinValor : pares.join(" · ");
}

// ---------------------------------------------------------------------------------------------
// Llamadas (el backend responde `{proveedores}`, `{senales}` y, en el historial, `{items}`)
// ---------------------------------------------------------------------------------------------

/** Lista envuelta en la clave que usa el backend para cada endpoint (`proveedores`, `senales` o `items`). */
function esquemaLista<T>(clave: "proveedores" | "senales" | "items", esquema: Esquema<T>): Esquema<T[]> {
  return {
    safeParse(valor) {
      const items = (valor as Record<string, unknown> | null)?.[clave];
      if (!Array.isArray(items)) return { success: false };
      const datos: T[] = [];
      for (const elemento of items as unknown[]) {
        const p = esquema.safeParse(elemento);
        if (!p.success || p.data === undefined) return { success: false };
        datos.push(p.data);
      }
      return { success: true, data: datos };
    },
  };
}

const llamar = <T>(ruta: string, esquema: Esquema<T> | null, opciones: { method?: string; body?: unknown } = {}) =>
  pedir<T>(ruta, esquema, opciones, mensajeDeErrorCatalogo);

const BASE = "/plataforma/catalogo";
const rutaProveedor = (ruc: string): string => `${BASE}/${encodeURIComponent(ruc)}`;

export const leerCatalogo = (busqueda?: string) =>
  llamar(
    busqueda === undefined || busqueda === "" ? BASE : `${BASE}?busqueda=${encodeURIComponent(busqueda)}`,
    esquemaLista("proveedores", proveedorGlobalDtoSchema),
  );

export const leerSenales = () => llamar(`${BASE}/senales`, esquemaLista("senales", senalCatalogoDtoSchema));

export const leerHistorialProveedor = (ruc: string) =>
  llamar(`${rutaProveedor(ruc)}/historial`, esquemaLista("items", historialCatalogoDtoSchema));

export const agregarProveedor = (cuerpo: CrearProveedorGlobal) =>
  llamar<undefined>(BASE, null, { method: "POST", body: cuerpo });

export const editarProveedor = (ruc: string, cuerpo: EditarProveedorGlobal) =>
  llamar<undefined>(rutaProveedor(ruc), null, { method: "PUT", body: cuerpo });
