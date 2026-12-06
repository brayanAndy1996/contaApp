// 045 · `SolAuth` real: abre sesión SOL, llega al menú, hace «Salir» y cierra. Resuelve sin valor.
import type { CredencialSol, SolAuth } from "@contapp/sunat";
import { exigirSinDebugPlaywright, type PoolNavegador } from "./navegador.js";
import { abrirSesionSol, cerrarComprobandoSalida, validarOpciones, type OpcionesSol } from "./sesion.js";

/** Presupuestos por omisión (P-6): 15 s por paso y 60 s por verificación. */
export const MS_POR_PASO_SOL = 15_000;
export const MS_TOTAL_SOL = 60_000;

export class PlaywrightSolAuth implements SolAuth {
  private readonly op: OpcionesSol;

  constructor(
    private readonly pool: PoolNavegador,
    op: Partial<OpcionesSol> = {},
  ) {
    exigirSinDebugPlaywright();
    this.op = {
      msPorPaso: op.msPorPaso ?? MS_POR_PASO_SOL,
      msTotal: op.msTotal ?? MS_TOTAL_SOL,
      ...(op.urlInicio === undefined ? {} : { urlInicio: op.urlInicio }),
    };
    validarOpciones(this.op);
  }

  async verificar(credencial: CredencialSol): Promise<void> {
    const sesion = await abrirSesionSol(this.pool, credencial, this.op);
    // Si «Salir» quedó tapado por una intermedia, no se da por verificada en silencio (H9).
    await cerrarComprobandoSalida(sesion);
  }
}
