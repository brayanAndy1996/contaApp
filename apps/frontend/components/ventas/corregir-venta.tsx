"use client";

import { corregirVentaSchema, vistaCorregirVentaSchema, type VentaDto } from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  COLUMNAS_COMPONENTE,
  MENSAJES_CORREGIR_VENTA as T,
  guardarCorreccionVenta,
  useVistaCorregirVenta,
} from "../../lib/corregir-venta";
import { conMiles, iguales } from "../../lib/montos-compras";
import { MENSAJES_VENTAS as M } from "../../lib/ventas";
import { Alert, Button, Input, Label } from "../ui";
import { DialogTitle } from "../ui/dialog";
import { DialogoVenta } from "./version-venta";

// «Corregir montos» (spec 059b, R-7, R-8; CA-6, CA-7, CA-12). Se editan los 7 componentes; el total, el cuadre del IGV y
// los demás bloqueos salen de la vista del servidor. No se guarda sin una vista al día; un bloqueo se muestra y no impide
// guardar. Si el total del SIRE no cuadraba, los mismos montos ya son un cambio y la vista se pide al abrir.

type Componente = (typeof COLUMNAS_COMPONENTE)[number];

export function CorregirVentaDialogo({
  clienteId,
  periodo,
  venta,
  bloqueo,
  alTerminar,
  alCancelar,
  alRechazo,
}: {
  clienteId: string;
  periodo: string;
  /** La fila tal como está ahora: si otra persona la cambia, los campos sin tocar muestran lo nuevo. */
  venta: VentaDto;
  /** Motivo del bloqueo del periodo, si se bloqueó con el diálogo abierto. */
  bloqueo: string | null;
  alTerminar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó la vista o el guardado: la pantalla vuelve a pedir lo que muestra. */
  alRechazo: (status: number) => void;
}) {
  const [escritos, setEscritos] = useState<Partial<Record<Componente, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);

  const valor = (c: Componente): string => escritos[c] ?? venta[c];
  const montos = Object.fromEntries(COLUMNAS_COMPONENTE.map((c) => [c, valor(c).trim()])) as Record<Componente, string>;
  const armado = vistaCorregirVentaSchema.safeParse({ montos });
  // «500» y «500.00» son el mismo monto.
  const hayCambios = !venta.cuadra || COLUMNAS_COMPONENTE.some((c) => !iguales(montos[c], venta[c]));
  const excluida = (venta.exclusion ?? null) !== null;
  const motivoDeBloqueo = excluida ? M.errores.venta_excluida! : bloqueo;
  const cuerpo = armado.success && hayCambios && motivoDeBloqueo === null ? armado.data : null;

  const vista = useVistaCorregirVenta(clienteId, periodo, venta, cuerpo);
  const lista = vista.estado === "lista" ? vista.vista : null;
  const errorDeVista = vista.estado === "error" ? vista.error : null;
  const puedeGuardar = !ocupado && lista !== null && cuerpo !== null;

  const avisar = useRef(alRechazo);
  useEffect(() => {
    avisar.current = alRechazo;
  });
  // Una vez por respuesta.
  useEffect(() => {
    if (errorDeVista !== null) avisar.current(errorDeVista.status);
  }, [errorDeVista]);

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (enviando.current || !puedeGuardar || cuerpo === null) return;
    const datos = corregirVentaSchema.safeParse({ versionBase: venta.version, ...cuerpo });
    if (!datos.success) {
      setError(M.datosInvalidos);
      return;
    }
    enviando.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await guardarCorreccionVenta(clienteId, periodo, venta.id, datos.data);
      if (r.ok) {
        alTerminar();
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      alRechazo(r.status);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    enviando.current = false;
    setOcupado(false);
  }

  const titulo = `${T.corregir} ${venta.serie}-${venta.numero}`;
  const mensaje = error ?? errorDeVista?.mensaje ?? motivoDeBloqueo;

  return (
    <DialogoVenta
      ocupado={ocupado}
      alCerrar={alCancelar}
      // Arriba: los bloqueos aparecen y desaparecen sin mover los campos.
      className="top-4 max-w-xl translate-y-0 gap-3 max-sm:p-4 sm:top-[6dvh] sm:max-h-[calc(94dvh-16px)]"
    >
      <DialogTitle className="text-lg">{titulo}</DialogTitle>
      <form onSubmit={(e) => void enviar(e)} noValidate className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          {COLUMNAS_COMPONENTE.map((c) => (
            <Label key={c}>
              {M.campos[c]}
              <Input
                type="text"
                // Una nota de crédito va en negativo y el teclado decimal del celular no trae el signo.
                inputMode={venta.tipo === "07" ? "text" : "decimal"}
                autoComplete="off"
                value={valor(c)}
                onChange={(e) => {
                  setEscritos((previos) => ({ ...previos, [c]: e.target.value }));
                  setError(null);
                }}
                disabled={ocupado}
                className="cifra min-w-0 font-normal max-lg:h-11"
              />
            </Label>
          ))}
        </div>

        {!armado.success && (
          <p role="alert" className="m-0 text-sm font-medium text-error">
            {T.montoNoValido}
          </p>
        )}

        <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="text-tinta-suave">{T.totalActual}</dt>
            <dd className="cifras m-0">{conMiles(venta.total)}</dd>
          </div>
          {lista && (
            <div className="flex gap-2 font-semibold">
              <dt>{T.totalNuevo}</dt>
              <dd className="cifras m-0">{conMiles(lista.despues.total)}</dd>
            </div>
          )}
        </dl>

        {vista.estado === "calculando" && (
          <p role="status" className="m-0 text-sm text-tinta-suave">
            {T.calculando}
          </p>
        )}
        {lista && lista.bloqueos.length > 0 && (
          <Alert tono="error" role="status">
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {lista.bloqueos.map((b, i) => (
                <li key={`${b.codigo}|${i}`}>{b.explicacion}</li>
              ))}
            </ul>
          </Alert>
        )}
        {lista?.avisos.includes("nota_en_positivo") && (
          <Alert tono="aviso" role="status">
            {T.notaEnPositivo}
          </Alert>
        )}
        {mensaje && <Alert tono="error">{mensaje}</Alert>}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!puedeGuardar} className="max-lg:h-11">
            {M.guardar}
          </Button>
          <Button variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
            {M.cancelar}
          </Button>
        </div>
      </form>
    </DialogoVenta>
  );
}
