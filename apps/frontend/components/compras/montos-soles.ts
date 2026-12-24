import type { DecisionMonedaMontos, FilaCompraVista } from "@contapp/shared";

// Spec 072: qué compras admiten cada acción sobre sus montos. Solo oculta: el servidor vuelve a validar. Una
// excluida no se ofrece (primero se restaura).

export function admiteMontos(fila: FilaCompraVista, decision: DecisionMonedaMontos): boolean {
  if (fila.excluida) return false;
  if (fila.estadoMontos === "por_confirmar") return true;
  return decision === "ya_en_soles" && fila.estadoMontos === "por_revisar";
}
