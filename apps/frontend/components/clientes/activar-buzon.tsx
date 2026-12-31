"use client";

import { lecturaCompletaSchema, type LecturaCompletaInput } from "@contapp/shared";
import { useId, useRef, useState } from "react";
import { MENSAJES, mensajeDeError, usePuede } from "../../lib/acceso";
import { fijarLecturaCompleta, type LecturaBuzonDto } from "../../lib/clientes";
import { fechaHoraLima } from "../../lib/fechas";
import {
  Alert,
  Button,
  Card,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from "../ui";

// Casilla «Activar buzón» de la ficha del cliente (spec 075, A-2, A-3): autorización de lectura completa. Marcarla
// pide confirmación; desmarcarla se aplica al momento. Sin `buzon.autorizar_lectura` se ve deshabilitada; con el cliente
// archivado, solo se puede desmarcar (revocar siempre es posible, T14-2). Solo comodidad: el backend valida.

export const PERMISO_BUZON_AUTORIZAR_LECTURA = "buzon.autorizar_lectura";

export const MENSAJES_ACTIVAR_BUZON = {
  tituloTarjeta: "Lectura del buzón SOL",
  casilla: "Activar buzón",
  inactivo: "ContApp solo abre los mensajes que ya figuran como leídos en SUNAT.",
  tituloConfirmar: "¿Activar el buzón de este cliente?",
  aviso:
    "ContApp abrirá en SUNAT todos los mensajes de este cliente, también los no leídos. SUNAT los marcará como leídos y eso no se deshace. Confirmo que el titular autoriza esta lectura.",
  confirmar: "Confirmar",
  cancelar: "Cancelar",
  activadoPor: (nombre: string | null, fecha: string | null) =>
    ["Activado", nombre ? `por ${nombre}` : "", fecha ? `el ${fecha}` : ""].filter(Boolean).join(" "),
  archivado: "El cliente está archivado y es de solo lectura.",
} as const;

const M = MENSAJES_ACTIVAR_BUZON;

export function ActivarBuzon({
  clienteId,
  archivado,
  lectura,
  onCambio,
}: {
  clienteId: string;
  archivado: boolean;
  lectura: LecturaBuzonDto;
  onCambio: (lectura: LecturaBuzonDto) => void;
}) {
  const puede = usePuede(PERMISO_BUZON_AUTORIZAR_LECTURA) === true;
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const casillaRef = useRef<HTMLInputElement>(null);
  const idCasilla = useId();

  async function guardar(datos: LecturaCompletaInput) {
    const valido = lecturaCompletaSchema.safeParse(datos);
    if (!valido.success) {
      setError(MENSAJES.errorGeneral);
      return;
    }
    setOcupado(true);
    setError(null);
    try {
      const r = await fijarLecturaCompleta(clienteId, valido.data);
      if (r.ok && r.datos) {
        onCambio(r.datos);
      } else if (r.status !== 401) {
        const codigo = (r.datos as { codigo?: string } | null)?.codigo;
        setError(
          r.status === 409 && codigo === "cliente_archivado" ? M.archivado : mensajeDeError(r.status, r.datos),
        );
      }
    } catch {
      setError(MENSAJES.errorGeneral);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card aria-label={M.tituloTarjeta} className="w-full max-w-xl">
      <CardTitle>{M.tituloTarjeta}</CardTitle>
      <Label htmlFor={idCasilla} className="min-h-10 flex-row items-center gap-2 font-normal text-tinta max-lg:min-h-11">
        <input
          ref={casillaRef}
          id={idCasilla}
          type="checkbox"
          checked={lectura.activa}
          // T14-2: en un archivado solo se puede desactivar (revocar siempre es posible); activarlo no.
          disabled={!puede || ocupado || (archivado && !lectura.activa)}
          onChange={(e) => {
            if (e.target.checked) setConfirmando(true);
            else void guardar({ activa: false });
          }}
          className="size-5 cursor-pointer accent-primario disabled:cursor-not-allowed max-lg:size-6"
        />
        {M.casilla}
      </Label>
      <p className="m-0 text-sm text-tinta-suave">
        {lectura.activa
          ? M.activadoPor(lectura.activadaPor, lectura.activadaEn ? fechaHoraLima(lectura.activadaEn) : null)
          : M.inactivo}
      </p>
      {error && (
        <Alert tono="error" role="alert">
          {error}
        </Alert>
      )}

      <Dialog open={confirmando} onOpenChange={setConfirmando}>
        <DialogContent
          mostrarCerrar={false}
          // Sin disparador, Radix no sabe a dónde devolver el foco: vuelve a la casilla.
          onCloseAutoFocus={(e) => {
            if (casillaRef.current) {
              e.preventDefault();
              casillaRef.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{M.tituloConfirmar}</DialogTitle>
            <DialogDescription>{M.aviso}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secundario" onClick={() => setConfirmando(false)} className="max-lg:h-11">
              {M.cancelar}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setConfirmando(false);
                void guardar({ activa: true, confirmo: true });
              }}
              className="max-lg:h-11"
            >
              {M.confirmar}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
