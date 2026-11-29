import { z } from "zod";

/**
 * Spec 037 (CA-1, D-1): cuerpo de `POST /clientes/:clienteId/eliminacion`. Solo valida la forma (11 dígitos); que el RUC
 * coincida con el del cliente lo decide la BD (422 `ruc_no_coincide`). Estricto: nada extra cambia el alcance.
 */
export const solicitarEliminacionSchema = z.strictObject({ ruc: z.string().regex(/^\d{11}$/) });
export type SolicitarEliminacionInput = z.infer<typeof solicitarEliminacionSchema>;
