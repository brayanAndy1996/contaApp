// 045 · `SolAuth` real: abre sesión SOL, llega al menú, hace «Salir» y cierra. Resuelve sin valor.
import type { CredencialSol, SolAuth } from "@contapp/sunat";
import { ErrorTransitorioSol } from "./errores.js";
import { exigirSinDebugPlaywright, MS_LANZAR_NAVEGADOR, MS_OPERACION_NAVEGADOR, type PoolNavegador } from "./navegador.js";
import { abrirSesionSol, cerrarComprobandoSalida, validarOpciones, type OpcionesSol } from "./sesion.js";

/** Presupuestos por omisión (P-6): 15 s por paso y 60 s por verificación. */
export const MS_POR_PASO_SOL = 15_000;
export const MS_TOTAL_SOL = 60_000;

/**
 * Tope de `verificar` completo (R2-3): `msTotal` + «Salir» (dos pasos) + un margen fijo para lanzar el navegador, crear y
 * cerrar el contexto. Los pasos ya tienen sus topes; este es el respaldo para que ningún trabajo quede colgado.
 */
export function msMaxVerificar(op: Pick<OpcionesSol, "msPorPaso" | "msTotal">): number {
  return op.msTotal + 2 * op.msPorPaso + MS_LANZAR_NAVEGADOR + 4 * MS_OPERACION_NAVEGADOR;
}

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
    const trabajo = (async () => {
      const sesion = await abrirSesionSol(this.pool, credencial, this.op);
      // Si «Salir» quedó tapado por una intermedia, no se da por verificada en silencio (H9).
      await cerrarComprobandoSalida(sesion);
    })();
    trabajo.catch(() => undefined);
    let reloj: NodeJS.Timeout | undefined;
    const vencido = new Promise<never>((_r, rechazar) => {
      reloj = setTimeout(() => rechazar(new ErrorTransitorioSol("timeout")), msMaxVerificar(this.op));
    });
    try {
      await Promise.race([trabajo, vencido]);
    } finally {
      clearTimeout(reloj);
    }
  }
}
