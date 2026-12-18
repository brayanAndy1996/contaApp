import type { EstudioPlataformaDto } from "@contapp/shared";

// Estudios de ejemplo de `GET /plataforma/estudios` con la forma de la spec 036 (D-4). Solo datos de prueba;
// sin RUC, razón social ni correos (D-6).

/** Plan de pago con RUCs adicionales contratados y actividad reciente. */
export const ESTUDIO_ACTIVO_036: EstudioPlataformaDto = {
  id: "t-uno",
  nombre: "Estudio Uno",
  plan: { codigo: "estudio", nombre: "Estudio" },
  estado: "activa",
  rucs: { usados: 7, limite: 12, extraContratados: 2 },
  usuarios: { activos: 3, maximo: 5 },
  ultimoUso: "2026-11-20T15:30:00.000Z",
  pruebaVenceEn: null,
  escrituraSire: true,
};

/** En prueba y con el vencimiento ya pasado; sin actividad ("Nunca"). */
export const ESTUDIO_PRUEBA_VENCIDA_036: EstudioPlataformaDto = {
  id: "t-dos",
  nombre: "Estudio Dos",
  plan: { codigo: "prueba", nombre: "Prueba" },
  estado: "prueba",
  rucs: { usados: 1, limite: 1, extraContratados: 0 },
  usuarios: { activos: 1, maximo: 1 },
  ultimoUso: null,
  pruebaVenceEn: "2026-10-01T12:00:00.000Z",
  escrituraSire: false,
};

/** En prueba con vencimiento futuro; el plan no tiene tope de usuarios. */
export const ESTUDIO_PRUEBA_VIGENTE_036: EstudioPlataformaDto = {
  id: "t-tres",
  nombre: "Estudio Tres",
  plan: { codigo: "prueba", nombre: "Prueba" },
  estado: "prueba",
  rucs: { usados: 0, limite: 1, extraContratados: 0 },
  usuarios: { activos: 2, maximo: null },
  ultimoUso: "2026-11-28T03:00:00.000Z",
  pruebaVenceEn: "2099-01-15T12:00:00.000Z",
  escrituraSire: false,
};

/** Sin suscripción: plan, estado, límites y extra nulos; los conteos son reales (CA-3). */
export const ESTUDIO_SIN_PLAN_036: EstudioPlataformaDto = {
  id: "t-cuatro",
  nombre: "Estudio Cuatro",
  plan: null,
  estado: null,
  rucs: { usados: 4, limite: null, extraContratados: null },
  usuarios: { activos: 2, maximo: null },
  ultimoUso: null,
  pruebaVenceEn: null,
  escrituraSire: false,
};

export const ESTUDIOS_036: EstudioPlataformaDto[] = [
  ESTUDIO_ACTIVO_036,
  ESTUDIO_PRUEBA_VENCIDA_036,
  ESTUDIO_PRUEBA_VIGENTE_036,
  ESTUDIO_SIN_PLAN_036,
];
