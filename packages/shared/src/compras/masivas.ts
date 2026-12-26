import { z } from "zod";
import { destinoCompraSchema, motivoExclusionSchema, reglaCompraSchema, versionBaseSchema } from "./esquemas.js";

// Spec 014 (D-15, DU-5, DU-6). Las masivas llevan hasta 5.000 filas explícitas, cada una con su versionBase.
// Son parciales: el servicio aplica las válidas y responde con las rechazadas.

export const MAX_ITEMS_MASIVA = 5000;

const itemMasivaSchema = z.object({ compraId: z.uuid(), versionBase: versionBaseSchema });
export type ItemMasiva = z.infer<typeof itemMasivaSchema>;

/** De 1 a 5.000 filas, sin `compraId` repetido (aunque cambie el versionBase). */
const itemsSchema = z
  .array(itemMasivaSchema)
  .min(1)
  .max(MAX_ITEMS_MASIVA)
  .superRefine((items, ctx) => {
    const vistos = new Set<string>();
    for (const [i, item] of items.entries()) {
      const id = item.compraId.toLowerCase();
      if (vistos.has(id)) {
        ctx.addIssue({ code: "custom", path: [i, "compraId"], message: "compraId repetido" });
        return;
      }
      vistos.add(id);
    }
  });

export const masivaClasificarSchema = z.object({ items: itemsSchema, destino: destinoCompraSchema });
export type MasivaClasificar = z.infer<typeof masivaClasificarSchema>;

/** Sin `confirmar` ni `dato`: en masa solo se aceptan las sugerencias que no los piden. */
export const masivaAceptarSchema = z.object({ items: itemsSchema, regla: reglaCompraSchema });
export type MasivaAceptar = z.infer<typeof masivaAceptarSchema>;

/** Spec 058a (P-4): un motivo para todas las filas del lote. */
export const masivaExcluirSchema = z.object({ items: itemsSchema, motivo: motivoExclusionSchema });
export type MasivaExcluir = z.infer<typeof masivaExcluirSchema>;

export const masivaRestaurarSchema = z.object({ items: itemsSchema });
export type MasivaRestaurar = z.infer<typeof masivaRestaurarSchema>;

/** Spec 072: «Convertir» (montos en dólares) o «Ya están en soles». El tipo de cambio es el de cada compra: nunca viaja. */
export const DECISIONES_MONEDA_MONTOS = ["convertir", "ya_en_soles"] as const;
export type DecisionMonedaMontos = (typeof DECISIONES_MONEDA_MONTOS)[number];
export const masivaMonedaMontosSchema = z.object({ items: itemsSchema, decision: z.enum(DECISIONES_MONEDA_MONTOS) });
export type MasivaMonedaMontos = z.infer<typeof masivaMonedaMontosSchema>;
