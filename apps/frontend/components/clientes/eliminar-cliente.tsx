"use client";

import { useEffect, useRef, useState } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_ELIMINACION as M,
  mensajeDeEliminacion,
  solicitarEliminacion,
  type EliminacionClienteDto,
} from "../../lib/clientes";
import { useRestaurarFoco } from "../../lib/restaurar-foco";
import { Alert, Button, Input, Label, panelDialogo, velo } from "../ui";

// Eliminación definitiva de un cliente archivado (spec 037, CA-12, D-1). Quién ve el botón lo decide la página
// (solo el Dueño con `clientes.archivar`); el backend vuelve a validarlo. El modal pide escribir el RUC exacto
// (sin recortar espacios) y solo habilita «Confirmar eliminación» con esa coincidencia. Todo texto del cliente sale
// como texto de React, nunca HTML.

interface Props {
  cliente: { id: string; ruc: string; razonSocial: string };
  onSolicitada: (eliminacion: EliminacionClienteDto) => void;
}

function Modal({
  cliente,
  onSolicitada,
  onCerrar,
}: Props & { onCerrar: () => void }) {
  const [ruc, setRuc] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enCurso = useRef(false);
  const campo = useRef<HTMLInputElement>(null);

  useRestaurarFoco();
  useEffect(() => {
    campo.current?.focus();
  }, []);

  async function confirmar() {
    if (enCurso.current || ruc !== cliente.ruc) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await solicitarEliminacion(cliente.id, ruc);
      if (r.ok && r.datos) {
        onSolicitada(r.datos);
        onCerrar();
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
    <>
      <div aria-hidden="true" className={velo} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="titulo-eliminar-cliente"
        aria-describedby="cuerpo-eliminar-cliente"
        onKeyDown={(e) => {
          if (e.key === "Escape" && !ocupado) onCerrar();
        }}
        className={panelDialogo}
      >
        <h2 id="titulo-eliminar-cliente" className="m-0 font-titulo text-lg font-bold">
          {M.titulo}
        </h2>
        <div id="cuerpo-eliminar-cliente" className="flex flex-col gap-2 text-sm text-tinta-media">
          <p className="m-0">
            <strong>{cliente.razonSocial}</strong> · <span className="font-mono">{cliente.ruc}</span>
          </p>
          <p className="m-0">{M.aviso}</p>
        </div>
        <Label>
          {M.campoRuc}
          <Input
            ref={campo}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={ruc}
            disabled={ocupado}
            onChange={(e) => setRuc(e.target.value)}
            className="max-lg:h-11"
          />
        </Label>
        {error && (
          <Alert tono="error" role="alert">
            {error}
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="secundario"
            disabled={ocupado}
            onClick={onCerrar}
            className="max-lg:h-11"
          >
            {M.cancelar}
          </Button>
          <Button
            type="button"
            disabled={ocupado || ruc !== cliente.ruc}
            onClick={() => void confirmar()}
            className="max-lg:h-11"
          >
            {M.confirmar}
          </Button>
        </div>
      </div>
    </>
  );
}

export function EliminarCliente({ cliente, onSolicitada }: Props) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="secundario"
        onClick={() => setAbierto(true)}
        className="self-start max-lg:h-11"
      >
        {M.boton}
      </Button>
      {abierto && (
        <Modal
          cliente={cliente}
          onSolicitada={onSolicitada}
          onCerrar={() => setAbierto(false)}
        />
      )}
    </>
  );
}
