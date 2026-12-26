import type { ReactNode } from "react";
import type { FilaCompraVista } from "@contapp/shared";
import { MENSAJES_COMPRAS as M } from "../../lib/compras";
import { ChipGasto, puntajeGasto } from "../gastos/chip-gasto";
import { MENSAJES_GASTOS } from "../../lib/gastos";
import { Badge } from "../ui";
import { TEXTOS_GRILLA as T } from "./columnas-compras";

// Celda «Comprobante» de la grilla (spec 058a). La fila tiene alto fijo (virtualización): el número va entero y no
// encoge; con varias marcas van una por línea, en dos líneas como máximo, y las que no caben quedan en «+N» (su texto
// está en `title` y para lectores de pantalla). Sin medir el DOM.

const LINEAS_DE_MARCAS = 2;

interface Marca {
  texto: string;
  /** La insignia a la vista; `alto` es la clase de alto según cuántas líneas haya. */
  insignia: (alto: string) => ReactNode;
}

const simple = (texto: string, tono?: "aviso" | "info", title?: string): Marca => ({
  texto,
  insignia: (alto) => (
    <Badge tono={tono} className={`${alto} min-w-0 max-w-full px-2`} title={title}>
      <span className="truncate">{texto}</span>
    </Badge>
  ),
});

// El orden es por importancia: las dos primeras son las que se ven, así que delante va lo que impide generar el archivo
// o cambia lo que se suma. Una marca nueva de menor peso va al final. El lector de pantalla las anuncia en este mismo orden.
function marcasDe(f: FilaCompraVista, resaltada: boolean): Marca[] {
  const marcas: Marca[] = [];
  if (f.excluida) marcas.push(simple(M.excluida));
  if (f.estadoMontos !== "en_soles") {
    const porConfirmar = f.estadoMontos === "por_confirmar";
    marcas.push(
      simple(
        porConfirmar ? T.porConfirmar : T.porRevisar,
        porConfirmar ? "aviso" : "info",
        M.montosSoles.ayudaMarca[f.estadoMontos],
      ),
    );
  }
  if (f.hallazgos.length > 0) {
    const texto = T.alertaDe(f.hallazgos.map((h) => h.regla).join(", "));
    const title = `${texto} · ${f.hallazgos.map((h) => h.explicacion).join(" · ")}`;
    marcas.push({
      texto,
      insignia: (alto) => (
        <Badge tono="aviso" className={`${alto} min-w-0 max-w-full gap-0 px-2`} title={title}>
          <span aria-hidden="true" className="shrink-0">⚠ </span>
          <span className="truncate">{texto}</span>
        </Badge>
      ),
    });
  }
  const puntaje = puntajeGasto(f.hallazgos);
  if (puntaje !== undefined) {
    marcas.push({
      texto: puntaje === null ? MENSAJES_GASTOS.chipSinPuntaje : MENSAJES_GASTOS.chip(puntaje),
      insignia: (alto) => <ChipGasto hallazgos={f.hallazgos} claseUnaLinea={alto} />,
    });
  }
  if (resaltada) marcas.push(simple(T.actualizada, "info"));
  if (f.origen === "agregada") marcas.push(simple(M.agregada));
  return marcas;
}

export function ComprobanteCompra({ fila, resaltada }: { fila: FilaCompraVista; resaltada: boolean }) {
  const marcas = marcasDe(fila, resaltada);
  const apiladas = marcas.length > 1;
  const alto = apiladas ? "h-4" : "h-5";
  const [primera, segunda] = marcas;
  const resto = marcas.slice(LINEAS_DE_MARCAS);
  return (
    <>
      <span className={`shrink-0 truncate font-mono font-medium ${apiladas ? "leading-4" : ""}`}>
        {fila.serie}-{fila.numero}
      </span>
      {primera && (
        <span className="flex min-w-0 shrink-0 flex-col items-start text-xs">
          {primera.insignia(alto)}
          {segunda && (
            <span className="flex min-w-0 max-w-full items-center gap-1">
              {segunda.insignia(alto)}
              {resto.length > 0 && (
                <span className="shrink-0 font-semibold leading-4" title={resto.map((m) => m.texto).join(" · ")}>
                  <span aria-hidden="true">+{resto.length}</span>
                  {resto.map((m) => (
                    <span key={m.texto} className="sr-only">
                      {" "}
                      {m.texto}
                    </span>
                  ))}
                </span>
              )}
            </span>
          )}
        </span>
      )}
    </>
  );
}
