import { z } from "zod";

// Spec 075 (A-3; plan 075, Contratos: HTTP). Casilla «Activar buzón»: autorización de lectura completa por cliente.

/** Cuerpo de `PUT /clientes/:clienteId/buzon/lectura-completa`. Activar exige `confirmo: true`; desactivar, no. */
export const lecturaCompletaSchema = z
  .strictObject({ activa: z.boolean(), confirmo: z.literal(true).optional() })
  .refine((c) => !c.activa || c.confirmo === true, { message: "confirmacion_requerida", path: ["confirmo"] });
export type LecturaCompletaInput = z.infer<typeof lecturaCompletaSchema>;

/** Estado de la casilla. `activadaPor` es el nombre del usuario; `activadaEn`, ISO. */
export interface LecturaBuzonDto {
  activa: boolean;
  activadaPor: string | null;
  activadaEn: string | null;
}
