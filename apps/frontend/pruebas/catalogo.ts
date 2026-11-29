import { uuidDe } from "./compras";

// Soporte de las pruebas de 033 · catálogo global de proveedores (T6, rojo). Es el CONTRATO que fija el frontend para T13:
//  - Textos visibles (`MENSAJES_CATALOGO`): T13 los define en `lib/catalogo.ts` con estos mismos textos.
//  - Rutas del plan 033 (Contratos: API), bajo `/api`, sin X-Estudio (super-admin).
//  - Forma de las respuestas (la del backend, `catalogo.controller.ts`): `{proveedores: ProveedorGlobalDto[]}`,
//    `{items: HistorialCatalogoDto[]}` y `{senales: SenalCatalogoDto[]}` (objetos planos con la forma de los DTOs de `shared/plataforma/catalogo`; no importan esquemas nuevos para no depender de T7).
// Solo datos de prueba; los RUC y razones sociales son de ejemplo.

export const BASE_CATALOGO = "/api/plataforma/catalogo";
export const RUTA_CATALOGO = `GET ${BASE_CATALOGO}`;
export const RUTA_CREAR_PROVEEDOR = `POST ${BASE_CATALOGO}`;
export const RUTA_SENALES = `GET ${BASE_CATALOGO}/senales`;
export const rutaEditarProveedor = (ruc: string) => `PUT ${BASE_CATALOGO}/${ruc}`;
export const rutaHistorialProveedor = (ruc: string) => `GET ${BASE_CATALOGO}/${ruc}/historial`;

export const RUC_SAN_JUAN = "20100000011";
export const RUC_BOLSAS = "20100000022";
export const RUC_NUEVO = "20555666777";
export const RUC_SENAL_ISC = "20300000033";
export const RUC_SENAL_ICB = "20300000044";
export const RUC_SENAL_DNG = "20300000055";
export const SCRIPT_HOSTIL = "<script>alert(1)</script>";

export const MENSAJES_CATALOGO = {
  tituloPagina: "Catálogo de proveedores",
  // Enlace de /admin hacia la pantalla (como «Diccionario» y «Planes»).
  enlaceCatalogo: "Catálogo",
  tituloCatalogo: "Proveedores del catálogo",
  tituloSenales: "Señales",
  tituloHistorial: "Historial del proveedor",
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
  sinProveedores: "Aún no hay proveedores en el catálogo.",
  sinSenales: "Aún no hay señales con suficientes estudios.",
  sinHistorial: "Este proveedor aún no tiene cambios.",
  errores: {
    ruc_existente: "Ese RUC ya está en el catálogo.",
    version_cambiada: "El proveedor cambió mientras lo editabas. Revisa los datos e inténtalo de nuevo.",
  },
  // Estado y marcas de cada fila
  activa: "Activa",
  inactiva: "Inactiva",
  marcaIsc: "ISC",
  marcaIcbper: "ICBPER",
  // Acciones por fila (el RUC desambigua el nombre accesible)
  editar: (ruc: string) => `Editar ${ruc}`,
  desactivar: (ruc: string) => `Desactivar ${ruc}`,
  activar: (ruc: string) => `Activar ${ruc}`,
  verHistorial: (ruc: string) => `Ver historial de ${ruc}`,
  marcar: (ruc: string, senal: string) => `Marcar ${ruc} ${senal}`,
  accion: { creado: "Creado", editado: "Editado", activado: "Activado", desactivado: "Desactivado" },
} as const;

export interface ProveedorPrueba {
  ruc: string;
  razonSocial: string | null;
  emisorIsc: boolean;
  emisorIcbper: boolean;
  nota: string | null;
  activa: boolean;
  version: number;
}

export const SAN_JUAN: ProveedorPrueba = {
  ruc: RUC_SAN_JUAN,
  razonSocial: "Corporación San Juan SAC",
  emisorIsc: true,
  emisorIcbper: false,
  nota: "Bebidas con ISC",
  activa: true,
  version: 1,
};
export const BOLSAS: ProveedorPrueba = {
  ruc: RUC_BOLSAS,
  razonSocial: "Bolsas del Sur SA",
  emisorIsc: false,
  emisorIcbper: true,
  nota: null,
  activa: false,
  version: 3,
};

export const catalogoDe = (proveedores: ProveedorPrueba[] = [SAN_JUAN, BOLSAS]) => ({ proveedores });

export interface HistorialPrueba {
  ruc: string;
  accion: "creado" | "editado" | "activado" | "desactivado";
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  usuarioId: string;
  ocurridaEn: string;
}

/** Del más reciente al más antiguo. */
export const HISTORIAL_SAN_JUAN: HistorialPrueba[] = [
  {
    ruc: RUC_SAN_JUAN,
    accion: "editado",
    antes: { nota: null },
    despues: { nota: "Bebidas con ISC" },
    usuarioId: uuidDe(5, 9),
    ocurridaEn: "2026-11-21T14:00:00.000Z",
  },
  {
    ruc: RUC_SAN_JUAN,
    accion: "creado",
    antes: null,
    despues: { emisorIsc: true },
    usuarioId: uuidDe(5, 9),
    ocurridaEn: "2026-11-20T14:00:00.000Z",
  },
];
export const historialDe = (items: HistorialPrueba[] = HISTORIAL_SAN_JUAN) => ({ items });

export interface SenalPrueba {
  ruc: string;
  senal: "DG" | "DGNG" | "DNG" | "R-ISC" | "R-ICB";
  n: number;
}
/** Solo celdas con n >= 3 (k-anonimidad): la pantalla muestra RUC, señal y n, nada más. */
export const SENALES: SenalPrueba[] = [
  { ruc: RUC_SENAL_ISC, senal: "R-ISC", n: 4 },
  { ruc: RUC_SENAL_ICB, senal: "R-ICB", n: 3 },
  { ruc: RUC_SENAL_DNG, senal: "DNG", n: 5 },
];
export const senalesDe = (senales: SenalPrueba[] = SENALES) => ({ senales });
