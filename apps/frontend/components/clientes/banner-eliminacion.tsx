"use client";

import { useRef, useState } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_ELIMINACION as M,
  cancelarEliminacion,
  mensajeDeEliminacion,
  type ClienteDto,
  type EliminacionClienteDto,
} from "../../lib/clientes";
import { fechaCorta } from "../../lib/fechas";
import { Alert, AlertTitle, Button } from "../ui";

// Aviso de «eliminación programada» de un cliente archivado (spec 037, CA-12, D-1, D-3). La fecha de purga la calcula el
// backend (solicitud + 7 días); aquí solo se muestra como día de Lima. Cancelar lo ve solo quien lo decide la página
// (el Dueño con `clientes.archivar`); el backend vuelve a validarlo.

export function BannerEliminacion({
  clienteId,
  eliminacion,
  puedeCancelar,
  onCancelada,
}: {
  clienteId: string;
  eliminacion: EliminacionClienteDto;
  puedeCancelar: boolean;
  onCancelada: (cliente: ClienteDto) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enCurso = useRef(false);

  async function cancelar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await cancelarEliminacion(clienteId);
      if (r.ok && r.datos) {
        onCancelada(r.datos);
        return;
      }
      if (r.status !== 401) setError(mensajeDeEliminacion(r.status, r.datos));
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    enCurso.current = false;
    setOcupado(false);
  }

  return (
    <div className="flex w-full max-w-xl flex-col gap-3">
      <Alert tono="aviso" role="status" className="flex-col">
        <AlertTitle>{M.bannerTitulo}</AlertTitle>
        <p className="m-0">{M.bannerCuerpo(fechaCorta(eliminacion.purgaEn))}</p>
      </Alert>
      {puedeCancelar && (
        <Button
          type="button"
          variant="secundario"
          disabled={ocupado}
          onClick={() => void cancelar()}
          className="self-start max-lg:h-11"
        >
          {M.cancelarEliminacion}
        </Button>
      )}
      {error && (
        <Alert tono="error" role="alert">
          {error}
        </Alert>
      )}
    </div>
  );
}
