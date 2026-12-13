"use client";

import { useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
} from "../ui";
import { MENSAJES_PLATAFORMA, type EstudioPlataforma } from "../../lib/plataforma";

// Interruptor «Envío a SUNAT» por estudio (spec 032, T22d, D-35). Solo presentación: pide confirmación y delega el
// cambio a la pantalla (`PUT /plataforma/estudios/:id/escritura-sire`). El servidor decide (super-admin con segundo factor).

export function InterruptorEnvioSunat({
  estudio,
  ocupado,
  onCambiar,
}: {
  estudio: EstudioPlataforma;
  ocupado: boolean;
  /** Pide el cambio al servidor; la pantalla muestra el resultado o el error. */
  onCambiar: (estudio: EstudioPlataforma, habilitada: boolean) => Promise<void>;
}) {
  const [pidiendo, setPidiendo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const encendido = estudio.escrituraSire;
  const M = MENSAJES_PLATAFORMA;

  async function confirmar() {
    setEnviando(true);
    try {
      await onCambiar(estudio, !encendido);
    } finally {
      setEnviando(false);
      setPidiendo(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Switch
        aria-label={M.envioSunat}
        checked={encendido}
        disabled={ocupado}
        onCheckedChange={() => setPidiendo(true)}
      />
      <span>{encendido ? M.envioEncendido : M.envioApagado}</span>
      <Dialog open={pidiendo} onOpenChange={(abierto) => !abierto && !enviando && setPidiendo(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{M.preguntaEnvio(encendido, estudio.nombre)}</DialogTitle>
            <DialogDescription>{encendido ? M.avisoApagar : M.avisoEncender}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secundario" disabled={enviando} onClick={() => setPidiendo(false)}>
              Cancelar
            </Button>
            <Button disabled={enviando} onClick={() => void confirmar()}>
              {encendido ? "Apagar" : "Encender"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
