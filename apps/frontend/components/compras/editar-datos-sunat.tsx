"use client";

import { editarCompraSchema, type FilaCompraVista } from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_COMPRAS as M, editarCompra, type ContextoCompras } from "../../lib/compras";
import {
  MENSAJES_DATOS_SUNAT as D,
  armarEdicion,
  camposVisibles,
  valoresDesde,
  type CampoDatos,
  type ValoresDatosSunat,
} from "../../lib/datos-sunat";
import { cn } from "../../lib/utils";
import { SeccionDatosSunat } from "../datos-sunat/seccion-datos-sunat";
import { Button, panelDialogo } from "../ui";
import { comprobanteDe, recargarTrasError, recargarTrasExito, type AlAvisar } from "./accion-compras";
import { useErrorAnunciado } from "./aviso-unico";

// Edición de los «Datos para SUNAT» de una compra (spec 043, T6; R-4, C-2 a C-4). Va aparte de la edición de montos de la grilla (015):
// un solo `editar` con `{ versionBase, cambios: { datosOficiales } }`. Mezcla por dato (014): lo que no cambió no viaja y vaciar un
// dato que existía envía `null`; nunca se envía `{}`. El CAR se muestra, no se edita. Espera al servidor y recarga fila y resumen.

export function EditarDatosSunat({
  contexto,
  fila,
  alTerminar,
  alCancelar,
  alAvisar,
}: {
  contexto: ContextoCompras;
  fila: FilaCompraVista;
  /** Tras guardar bien, para que quien lo abrió lo cierre. */
  alTerminar: () => void;
  alCancelar: () => void;
  alAvisar?: AlAvisar;
}) {
  const [valores, setValores] = useState<ValoresDatosSunat>(() => valoresDesde(fila.datosOficiales));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const { avisarError, rolDe } = useErrorAnunciado(alAvisar);
  const raiz = useRef<HTMLFormElement>(null);
  const comprobante = comprobanteDe(fila);
  const visibles = camposVisibles("compras", fila.tipo);

  useEffect(() => {
    raiz.current?.querySelector<HTMLElement>("input:not(:disabled)")?.focus();
  }, []);

  const poner = (campo: CampoDatos, valor: string) => {
    setValores((previos) => ({ ...previos, [campo]: valor }));
    setError(null);
  };

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (ocupado) return;
    const armado = armarEdicion(fila.tipo, fila.datosOficiales, valores);
    if (!armado.ok) {
      setError(armado.mensaje);
      return;
    }
    if (armado.datos === null) {
      setError(D.sinCambios);
      return;
    }
    const cuerpo = editarCompraSchema.safeParse({
      versionBase: fila.version,
      cambios: { datosOficiales: armado.datos },
    });
    if (!cuerpo.success) {
      setError(`${D.datosInvalidos} ${D.titulo}.`);
      return;
    }
    setError(null);
    setOcupado(true);
    try {
      const r = await editarCompra(contexto.clienteId, contexto.periodo, fila.id, cuerpo.data);
      if (r.ok) {
        await recargarTrasExito(contexto, fila.id);
        alAvisar?.(D.guardados, "ok");
        alTerminar();
        return;
      }
      await recargarTrasError(contexto, fila.id, r);
      const texto = r.codigo === "version_obsoleta" ? M.versionObsoleta : r.mensaje;
      setError(texto);
      avisarError(texto);
    } catch {
      setError(MENSAJES.errorGeneral);
      avisarError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  return (
    <form
      ref={raiz}
      role="dialog"
      aria-modal="true"
      aria-label={D.tituloEdicion(comprobante)}
      onSubmit={(e) => void enviar(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !ocupado) alCancelar();
      }}
      noValidate
      className={cn(panelDialogo, "max-w-3xl gap-3")}
    >
      <h3 className="font-titulo text-lg font-semibold text-tinta">{D.tituloEdicion(comprobante)}</h3>
      {!visibles.vencimiento && !visibles.modificado && !visibles.damAnio && (
        <p className="m-0 text-sm text-tinta-media">{D.sinCampos}</p>
      )}
      <SeccionDatosSunat
        libro="compras"
        tipo={fila.tipo}
        valores={valores}
        alCambiar={poner}
        car={fila.datosOficiales?.car}
        mostrarCar
        deshabilitado={ocupado}
      />
      <p className="m-0 text-xs text-tinta-suave">{D.borrarAyuda}</p>
      {error && (
        <p role={rolDe(error)} className="m-0 text-sm font-medium text-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={ocupado} className="max-lg:h-11">
          {D.guardar}
        </Button>
        <Button variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
          {D.cancelar}
        </Button>
      </div>
    </form>
  );
}
