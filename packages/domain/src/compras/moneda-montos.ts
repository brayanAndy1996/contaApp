// Spec 072 · stub de T1: solo contratos; los implementa T2 (y quita el eslint-disable).
/* eslint-disable @typescript-eslint/no-unused-vars */
import type { MontosComprobante } from "../comprobante/index";
import type { DocumentoMoneda, Moneda } from "../dinero/index";

export interface MontosGuardados extends DocumentoMoneda {
  readonly origen: "sire" | "agregada";
  readonly monedaMontos: "PEN" | null;
}

export function monedaDeMontos(_c: MontosGuardados): Moneda {
  throw new Error("072 T2: monedaDeMontos sin implementar");
}

export function montosPorConfirmar(_c: MontosGuardados): boolean {
  throw new Error("072 T2: montosPorConfirmar sin implementar");
}

export function altaEnSoles(_m: MontosComprobante, _d: DocumentoMoneda): MontosComprobante {
  throw new Error("072 T2: altaEnSoles sin implementar");
}
