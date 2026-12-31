"use client";

import type { VentaDto } from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_DATOS_SUNAT as D,
  armarEdicionVenta,
  exigeNombreCliente,
  valoresDesde,
  type CampoDatos,
  type ValoresDatosSunat,
} from "../../lib/datos-sunat";
import { useRestaurarFoco } from "../../lib/restaurar-foco";
import { editarDatosSunatVenta } from "../../lib/ventas";
import { cn } from "../../lib/utils";
import { SeccionDatosSunat } from "../datos-sunat/seccion-datos-sunat";
import { Alert, Button, panelDialogo } from "../ui";

// Edición de los «Datos para SUNAT» de una venta (spec 043, T8b; R-8): nombre del cliente, vencimiento (tipo 14) y documento modificado
// (07, 08, 87, 88; sin código de aduana). Mezcla por dato: lo que no cambió no viaja, vaciar un dato que existía envía `null` y nunca se
// envía `{}`. Los montos de una venta no se editan. Espera al servidor (sin actualización optimista) y devuelve la `VentaDto` de la
// respuesta para que la pantalla refresque la fila. La regla de si el periodo admite la edición la valida el servidor (403 y 409).

export function EditarDatosSunatVenta({
  clienteId,
  periodo,
  venta,
  alTerminar,
  alCancelar,
  alFallar,
}: {
  clienteId: string;
  periodo: string;
  venta: VentaDto;
  /** Guardado bien: recibe la venta actualizada del servidor; quien lo abrió refresca la fila y cierra. */
  alTerminar: (venta: VentaDto) => void;
  alCancelar: () => void;
  /** El servidor rechazó (403, 404 o 409): la pantalla vuelve a pedir el estado. */
  alFallar?: (status: number, codigo: string) => void;
}) {
  const [valores, setValores] = useState<ValoresDatosSunat>(() => valoresDesde(venta.datosOficiales));
  const [error, setError] = useState<string | null>(null);
  const [errorNombre, setErrorNombre] = useState<string | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const raiz = useRef<HTMLFormElement>(null);
  const clave = `${venta.serie}-${venta.numero}`;
  const titulo = D.tituloEdicion(clave);

  useRestaurarFoco();
  useEffect(() => {
    raiz.current?.querySelector<HTMLElement>("input:not(:disabled)")?.focus();
  }, []);

  const poner = (campo: CampoDatos, valor: string) => {
    setValores((previos) => ({ ...previos, [campo]: valor }));
    setError(null);
    setErrorNombre(undefined);
  };

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (ocupado) return;
    const armado = armarEdicionVenta(venta.tipo, venta.datosOficiales, valores);
    if (!armado.ok) {
      // El nombre del cliente inválido se explica junto al campo; si solo falla eso, no hace falta la alerta general.
      const soloNombre = armado.campos?.length === 1 && armado.campos[0] === "nombreContraparte";
      setErrorNombre(armado.campos?.includes("nombreContraparte") ? D.nombreClienteInvalido : undefined);
      setError(soloNombre ? null : armado.mensaje);
      return;
    }
    if (armado.datos === null) {
      setError(D.sinCambios);
      return;
    }
    setError(null);
    setErrorNombre(undefined);
    setOcupado(true);
    try {
      const r = await editarDatosSunatVenta(clienteId, periodo, venta.id, armado.datos);
      if (r.ok) {
        alTerminar(r.datos);
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      if (r.status === 403 || r.status === 404 || r.status === 409) alFallar?.(r.status, r.codigo);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  return (
    <form
      ref={raiz}
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      onSubmit={(e) => void enviar(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !ocupado) alCancelar();
      }}
      noValidate
      className={cn(panelDialogo, "max-w-3xl gap-3")}
    >
      <h3 className="m-0 font-titulo text-lg font-semibold text-tinta">{titulo}</h3>
      <SeccionDatosSunat
        libro="ventas"
        tipo={venta.tipo}
        valores={valores}
        alCambiar={poner}
        // 072: el umbral es en soles; solo quedan en dólares una por confirmar o una sin tipo de cambio.
        nombreObligatorio={exigeNombreCliente(
          venta.tipo,
          venta.moneda === "USD" && (venta.tipoCambio === null || venta.estadoMontos === "por_confirmar") ? "USD" : "PEN",
          venta.total,
          venta.exportacion,
        )}
        errorNombre={errorNombre}
        deshabilitado={ocupado}
      />
      <p className="m-0 text-xs text-tinta-suave">{D.borrarAyudaVenta}</p>
      {error && <Alert tono="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={ocupado} className="max-lg:h-11">
          {D.guardar}
        </Button>
        <Button type="button" variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
          {D.cancelar}
        </Button>
      </div>
    </form>
  );
}
