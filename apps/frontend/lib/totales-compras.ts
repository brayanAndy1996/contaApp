import type { TotalesCompras } from "@contapp/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { obtenerTotalesCompras, type FiltrosCompras } from "./compras";
import { useSecuencia } from "./secuencia";

// Totales al pie de todo lo filtrado (spec 058a, R-2): los suma el servidor (`GET …/compras/totales`). Aquí solo se
// piden con los filtros del listado y se descartan las respuestas viejas. Si fallan no hay cifras.

export type EstadoTotales = "cargando" | "listo" | "error";

export interface OpcionesTotalesCompras {
  clienteId: string;
  periodo: string;
  activo: boolean;
  filtros: FiltrosCompras;
}

export interface UsoTotalesCompras {
  totales: TotalesCompras | null;
  estado: EstadoTotales;
  /** Vuelve a pedir con los filtros vigentes (tras una acción que cambie montos). */
  recargar: () => Promise<void>;
}

export function useTotalesCompras({
  clienteId,
  periodo,
  activo,
  filtros,
}: OpcionesTotalesCompras): UsoTotalesCompras {
  const pedido = useMemo(
    () => ({ clienteId, periodo, activo, filtros }),
    [clienteId, periodo, activo, filtros],
  );
  // Las cifras se guardan con su pedido: con otros filtros no se muestran, ni siquiera un instante.
  const [dato, setDato] = useState<{
    pedido: OpcionesTotalesCompras;
    totales: TotalesCompras | null;
    estado: EstadoTotales;
  } | null>(null);
  const vigentes = useRef(pedido);
  const secuencia = useRef(useSecuencia()).current;

  const recargar = useCallback(async () => {
    const actual = vigentes.current;
    if (!actual.activo) return;
    const id = secuencia.nueva();
    // Con los mismos filtros, las cifras anteriores se conservan mientras llegan las nuevas.
    setDato((previo) => ({
      pedido: actual,
      totales: previo?.pedido === actual ? previo.totales : null,
      estado: "cargando",
    }));
    const r = await obtenerTotalesCompras(actual.clienteId, actual.periodo, actual.filtros);
    if (!secuencia.vigente(id)) return;
    setDato({ pedido: actual, totales: r.ok ? r.datos : null, estado: r.ok ? "listo" : "error" });
  }, [secuencia]);

  useEffect(() => {
    vigentes.current = pedido;
    void recargar();
    return () => secuencia.invalidar();
  }, [pedido, recargar, secuencia]);

  const actual = dato?.pedido === pedido ? dato : null;
  return {
    totales: actual?.totales ?? null,
    estado: actual?.estado ?? "cargando",
    recargar,
  };
}
