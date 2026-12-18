"use client";

import { useRef, useState } from "react";
import type { OperacionEnvio, PrepararEnvioRespuestaDto } from "@contapp/shared";
import { MENSAJES_ENVIO as M, prepararEnvio, type LibroEnvio } from "../../lib/envios";
import { Alert, Button } from "../ui";
import { ConfirmarEnvio } from "./confirmar-envio";

// Botón «Enviar a SUNAT» (spec 032, T12; R-1, R-4, R-5, CA-1, CA-2, CA-3, CA-9, D-13). Sin `sire.enviar` o con la escritura
// del estudio apagada no se dibuja nada. Sin versión generada, con versión provisional o con el periodo en un estado que no
// admite la operación queda deshabilitado con su motivo. Al pulsar pide `preparar` y abre la doble confirmación; el 202 de
// `confirmar` avisa con el `envioId`. Ocultar o deshabilitar es comodidad: el backend vuelve a validar (RNF-007).

/** Lo que el botón necesita de la versión vigente de `archivo_generado` (012b). */
export interface VersionEnviable {
  id: string;
  provisional: boolean;
  /** SHA-256 completo del ZIP: viaja en `confirmar`, nunca se muestra. */
  sha256Zip: string;
}

const ETIQUETAS: Record<OperacionEnvio, string> = {
  reemplazar: M.enviar,
  aceptar: M.aceptar,
  preliminar: M.preliminar,
};

export function BotonEnviar({
  clienteId,
  periodo,
  libro,
  version,
  periodoGenerado,
  puedeEnviar,
  escrituraHabilitada,
  operacion = "reemplazar",
  reenvio = false,
  alEnviado,
}: {
  clienteId: string;
  periodo: string;
  libro: LibroEnvio;
  /** La versión vigente, o `null` si aún no se generó ninguna. */
  version: VersionEnviable | null;
  /** El periodo está en un estado que admite esta operación (R-1: `generado`; el preliminar también tras `enviado`). */
  periodoGenerado: boolean;
  /** `sire.enviar`. */
  puedeEnviar: boolean;
  /** Bandera de escritura del estudio encendida (R-4, D-11). */
  escrituraHabilitada: boolean;
  operacion?: OperacionEnvio;
  /** D-13: etiqueta «Reenviar a SUNAT»; el flujo es el mismo y el servidor decide si procede. */
  reenvio?: boolean;
  /** El 202 de `confirmar`: la pantalla pasa a seguir ese envío. */
  alEnviado?: (envioId: string) => void;
}) {
  const [preparando, setPreparando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<PrepararEnvioRespuestaDto | null>(null);
  // Un doble clic no abre dos confirmaciones: queda tomado mientras se prepara y mientras el modal esté abierto.
  const enCurso = useRef(false);

  if (!puedeEnviar || !escrituraHabilitada) return null;

  const motivo =
    version === null
      ? M.sinVersion
      : version.provisional
        ? M.versionProvisional
        : !periodoGenerado
          ? M.periodoNoGenerado
          : null;

  async function preparar() {
    if (version === null || motivo !== null || enCurso.current) return;
    enCurso.current = true;
    setPreparando(true);
    setError(null);
    try {
      const r = await prepararEnvio(clienteId, periodo, libro, { versionId: version.id, operacion });
      if (r.ok) {
        setConfirmacion(r.datos);
        return;
      }
      // 401: la sesión caducó y `api()` ya llevó al login.
      if (r.status !== 401) setError(r.mensaje);
      enCurso.current = false;
    } catch {
      enCurso.current = false;
    } finally {
      setPreparando(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Button
        variant={reenvio ? "secundario" : "primario"}
        disabled={motivo !== null || preparando || confirmacion !== null}
        onClick={() => void preparar()}
        className="min-h-11 w-fit lg:min-h-10"
      >
        {preparando ? M.preparando : reenvio ? M.reenviar : ETIQUETAS[operacion]}
      </Button>
      {motivo !== null && <p className="m-0 text-sm text-tinta-suave">{motivo}</p>}
      <div aria-live="polite">{error && <Alert tono="error">{error}</Alert>}</div>
      {confirmacion !== null && version !== null && (
        <ConfirmarEnvio
          clienteId={clienteId}
          periodo={periodo}
          libro={libro}
          operacion={operacion}
          confirmacion={confirmacion}
          sha256Zip={version.sha256Zip}
          alConfirmado={(r) => {
            enCurso.current = false;
            setConfirmacion(null);
            alEnviado?.(r.envioId);
          }}
          alCancelar={() => {
            enCurso.current = false;
            setConfirmacion(null);
          }}
        />
      )}
    </div>
  );
}
