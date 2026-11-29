"use client";

import { useEffect, useId, useRef, type FormEvent } from "react";
import { MENSAJES_CATALOGO as M, type FormularioProveedor } from "../../lib/catalogo";
import { Button, Card, Input, Label } from "../ui";

// Formulario del catálogo global (spec 033, D-3): siempre visible. Agregar un proveedor o, tras «Editar», cambiar el que se
// eligió (el RUC no se edita). Solo captura: valida y escribe quien lo monta. `enfocar` cambia cuando una acción (Editar o
// Marcar) rellena el formulario, para llevar el foco al RUC o a la razón social.

export function CatalogoFormulario({
  valores,
  alCambiar,
  editando,
  ocupado,
  enfocar,
  alEnviar,
  alCancelar,
}: {
  valores: FormularioProveedor;
  alCambiar: (valores: FormularioProveedor) => void;
  editando: boolean;
  ocupado: boolean;
  enfocar: number;
  alEnviar: () => void;
  alCancelar: () => void;
}) {
  const id = useId();
  const ruc = useRef<HTMLInputElement>(null);
  const razon = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (enfocar === 0) return;
    (editando ? razon : ruc).current?.focus();
  }, [enfocar, editando]);

  function enviar(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    alEnviar();
  }

  return (
    <Card className="max-w-xl gap-4 p-4 sm:p-6">
      <form onSubmit={enviar} noValidate className="flex min-w-0 flex-col gap-4">
        <h2 className="m-0 font-titulo text-lg font-bold text-tinta">{editando ? `${M.textoEditar} ${valores.ruc}` : M.agregar}</h2>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-ruc`}>{M.campoRuc}</Label>
          <Input
            id={`${id}-ruc`}
            ref={ruc}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={11}
            value={valores.ruc}
            disabled={ocupado || editando}
            onChange={(e) => alCambiar({ ...valores, ruc: e.target.value })}
            className="font-mono max-lg:h-11"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-razon`}>{M.campoRazonSocial}</Label>
          <Input
            id={`${id}-razon`}
            ref={razon}
            type="text"
            autoComplete="off"
            value={valores.razonSocial}
            disabled={ocupado}
            onChange={(e) => alCambiar({ ...valores, razonSocial: e.target.value })}
            className="max-lg:h-11"
          />
        </div>
        <div className="flex min-w-0 flex-wrap gap-x-6 gap-y-1">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-tinta lg:min-h-8">
            <input
              type="checkbox"
              checked={valores.emisorIsc}
              disabled={ocupado}
              onChange={(e) => alCambiar({ ...valores, emisorIsc: e.target.checked })}
              className="size-5 shrink-0 cursor-pointer accent-primario disabled:cursor-not-allowed"
            />
            {M.campoIsc}
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-tinta lg:min-h-8">
            <input
              type="checkbox"
              checked={valores.emisorIcbper}
              disabled={ocupado}
              onChange={(e) => alCambiar({ ...valores, emisorIcbper: e.target.checked })}
              className="size-5 shrink-0 cursor-pointer accent-primario disabled:cursor-not-allowed"
            />
            {M.campoIcbper}
          </label>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-nota`}>{M.campoNota}</Label>
          <Input
            id={`${id}-nota`}
            type="text"
            autoComplete="off"
            value={valores.nota}
            disabled={ocupado}
            onChange={(e) => alCambiar({ ...valores, nota: e.target.value })}
            className="max-lg:h-11"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={ocupado} className="max-lg:h-11">
            {editando ? M.guardarCambios : M.agregar}
          </Button>
          {editando && (
            <Button type="button" variant="secundario" disabled={ocupado} onClick={alCancelar} className="max-lg:h-11">
              {M.cancelar}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
