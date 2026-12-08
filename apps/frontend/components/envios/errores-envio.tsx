"use client";

import { useState } from "react";
import type { ErrorSunatEnvioDto } from "@contapp/shared";
import { MENSAJES_ENVIO as M, descargarReporteEnvio, type LibroEnvio } from "../../lib/envios";
import { Alert, Button } from "../ui";

// Errores de SUNAT de un envío (spec 032, T12; R-8, P-8, CA-6, CA-7, CA-11): hasta 200 `cod · mensaje` con su línea y,
// si el servidor guardó el reporte, «Descargar reporte de errores». Todo texto de SUNAT va como texto de React (nunca
// HTML) y el adjunto se guarda tal cual, sin interpretarlo. Sin errores y sin reporte no dibuja nada.

export function ErroresEnvio({
  clienteId,
  periodo,
  libro,
  envioId,
  errores,
  omitidos,
  hayReporte,
}: {
  clienteId: string;
  periodo: string;
  libro: LibroEnvio;
  envioId: string;
  errores: readonly ErrorSunatEnvioDto[];
  /** `erroresOmitidos` del detalle: los que pasaron el tope y no se muestran. */
  omitidos: number;
  hayReporte: boolean;
}) {
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function descargar() {
    if (descargando) return;
    setDescargando(true);
    setError(null);
    try {
      const r = await descargarReporteEnvio(clienteId, periodo, libro, envioId);
      if (!r.ok) {
        // 401: la sesión caducó y `api()` ya llevó al login; no se agrega otro aviso.
        if (r.status !== 401) setError(M.errorReporte);
        return;
      }
      const url = URL.createObjectURL(r.archivo);
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = r.nombre;
      enlace.rel = "noopener";
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError(M.errorReporte);
    } finally {
      setDescargando(false);
    }
  }

  if (errores.length === 0 && !hayReporte) return null;

  return (
    <section aria-label={M.tituloErrores} className="flex flex-col gap-2">
      <h4 className="m-0 font-titulo text-[15px] font-bold">{M.tituloErrores}</h4>
      {errores.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
          {errores.map((e, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 rounded-control border border-linea bg-hoja-alterna px-3 py-2">
              <span className="min-w-0 break-words">{M.error(e.cod, e.mensaje)}</span>
              {e.linea !== null && <span className="text-xs text-tinta-suave">{M.linea(e.linea)}</span>}
            </li>
          ))}
        </ul>
      )}
      {omitidos > 0 && <p className="m-0 text-sm text-tinta-suave">{M.erroresOmitidos(omitidos)}</p>}
      {hayReporte && (
        <Button
          variant="secundario"
          size="sm"
          disabled={descargando}
          onClick={() => void descargar()}
          className="min-h-11 w-fit lg:min-h-8"
        >
          {descargando ? M.descargandoReporte : M.descargarReporte}
        </Button>
      )}
      <div aria-live="polite">{error && <Alert tono="error">{error}</Alert>}</div>
    </section>
  );
}
