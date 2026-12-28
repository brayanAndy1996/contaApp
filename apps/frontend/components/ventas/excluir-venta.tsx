"use client";

import { excluirVentaSchema, type NotasDeVentaDto } from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_CORREGIR_VENTA } from "../../lib/corregir-venta";
import { useRestaurarFoco } from "../../lib/restaurar-foco";
import { MENSAJES_VENTAS as M, excluirVenta } from "../../lib/ventas";
import { Alert, Button, Input, Label, panelDialogo } from "../ui";

// Excluir una venta del SIRE, con error o sin él (spec 012b, T15; 059a, R-1, R-2). `alertdialog` con motivo obligatorio
// de 1 a 200 caracteres en una línea, los avisos (salto en la numeración; una anulada va en 0.00, con «Poner en 0.00») y
// «Confirmar»/«Cancelar».
// Espera la respuesta del servidor (sin actualización optimista); el motivo es texto del usuario y nunca se interpreta
// como HTML. Que solo se excluya lo del SIRE lo valida el backend (409 `no_excluible`).

export function ExcluirVenta({
  clienteId,
  periodo,
  ventaId,
  clave,
  notas,
  alTerminar,
  alCancelar,
  alFallar,
  alPonerEnCero,
}: {
  clienteId: string;
  periodo: string;
  ventaId: string;
  /** `serie-número`, de la grilla o del error del previo. */
  clave: string | null;
  /** 059a (R-13): notas de la venta según la correlatividad ya cargada; avisan y no bloquean. */
  notas?: NotasDeVentaDto;
  /** Excluida bien: la pantalla recarga previo, grilla y resumen y cierra el diálogo. */
  alTerminar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó (409/403/404): la pantalla vuelve a pedir el estado. */
  alFallar?: (status: number, codigo: string) => void;
  /** 059b (P-5): una anulada va en 0.00; sin excluir ni pedir motivo, la pantalla abre ese otro diálogo. */
  alPonerEnCero?: () => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const titulo = clave === null ? M.excluirVenta : M.excluirComprobante(clave);
  const avisoNotas = clave !== null && notas ? M.notasDeExcluida(clave, notas) : null;

  useRestaurarFoco();
  useEffect(() => {
    campo.current?.focus();
  }, []);

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (ocupado) return;
    const analisis = excluirVentaSchema.safeParse({ motivo });
    if (!analisis.success) {
      setError(M.motivoExclusionInvalido);
      return;
    }
    setError(null);
    setOcupado(true);
    try {
      const r = await excluirVenta(clienteId, periodo, ventaId, analisis.data);
      if (r.ok) {
        alTerminar();
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      alFallar?.(r.status, r.codigo);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  return (
    <form
      role="alertdialog"
      aria-modal="true"
      aria-label={titulo}
      aria-describedby={`excluir-venta-aviso excluir-venta-anulada${avisoNotas ? " excluir-venta-notas" : ""}`}
      onSubmit={(e) => void enviar(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !ocupado) alCancelar();
      }}
      noValidate
      className={panelDialogo}
    >
      <h3 className="m-0 font-titulo text-lg font-bold text-tinta">{titulo}</h3>
      <p
        id="excluir-venta-aviso"
        className="m-0 rounded-control border border-aviso-borde bg-aviso-fondo px-3.5 py-3 text-sm text-aviso"
      >
        {M.avisoExcluir}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <p id="excluir-venta-anulada" className="m-0 text-sm text-tinta-media">
          {M.avisoExcluirAnulada}
        </p>
        {alPonerEnCero && (
          <Button variant="secundario" size="sm" onClick={alPonerEnCero} disabled={ocupado} className="max-lg:h-11">
            {MENSAJES_CORREGIR_VENTA.cero}
          </Button>
        )}
      </div>
      {avisoNotas && (
        <p
          id="excluir-venta-notas"
          className="m-0 break-words rounded-control border border-aviso-borde bg-aviso-fondo px-3.5 py-3 text-sm text-aviso"
        >
          {avisoNotas}
        </p>
      )}
      <Label>
        {M.motivoExclusion}
        <Input
          ref={campo}
          type="text"
          autoComplete="off"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          aria-invalid={error !== null}
          className="font-normal max-lg:h-11"
        />
      </Label>
      {error && <Alert tono="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={ocupado} className="max-lg:h-11">
          {M.confirmar}
        </Button>
        <Button
          type="button"
          variant="secundario"
          onClick={alCancelar}
          disabled={ocupado}
          className="max-lg:h-11"
        >
          {M.cancelar}
        </Button>
      </div>
    </form>
  );
}
