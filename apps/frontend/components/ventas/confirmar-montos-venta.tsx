"use client";

import type { DecisionMonedaMontos, MontosVentaDto, VentaDto } from "@contapp/shared";
import { useRef, useState } from "react";
import { MENSAJES } from "../../lib/acceso";
import { useVistaSolesVenta } from "../../lib/alta-soles";
import { MENSAJES_CORREGIR_VENTA as COR, importeDeVersion, useVersionesVenta } from "../../lib/corregir-venta";
import { iguales } from "../../lib/montos-compras";
import {
  COLUMNAS_MONTO_VENTA,
  COMPONENTES_VENTA,
  MENSAJES_VENTAS as M,
  cambiarMonedaMontosVenta,
  estaPorConfirmar,
} from "../../lib/ventas";
import { Alert, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";
import { DialogTitle } from "../ui/dialog";
import { DialogoVenta } from "./version-venta";

// «Convertir a soles» y «Ya están en soles» de una venta agregada con montos en dólares (spec 072, R-8). Muestra antes →
// después y no escribe hasta confirmar. Los montos vigentes salen de `GET …/versiones` y los soles SIEMPRE del servidor
// (`vista-soles`, no escribe): aquí no se multiplica ni se suma. Sin esa vista no se puede confirmar. Tras un 409 de
// versión se releen las versiones y se confirma sobre lo nuevo.

const T = M.montosSoles;

export function ConfirmarMontosVenta({
  clienteId,
  periodo,
  venta,
  decision,
  bloqueo,
  alTerminar,
  alCancelar,
  alRechazo,
}: {
  clienteId: string;
  periodo: string;
  /** La fila al abrir: de aquí salen el comprobante y el tipo de cambio (que no cambian). */
  venta: VentaDto;
  decision: DecisionMonedaMontos;
  /** Motivo del bloqueo del periodo, si se bloqueó con el diálogo abierto. */
  bloqueo: string | null;
  alTerminar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó la lectura o la escritura: la pantalla vuelve a pedir lo que muestra. */
  alRechazo: (status: number) => void;
}) {
  const { datos, error: errorDeLectura, releer } = useVersionesVenta(clienteId, periodo, venta.id, alRechazo);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  /** Tras un rechazo que no es de versión, repetir daría lo mismo. */
  const [rechazado, setRechazado] = useState(false);
  const enviando = useRef(false);
  const cancelar = useRef<HTMLButtonElement>(null);

  const vigente = datos?.versiones.find((v) => v.n === datos.version);
  // Puede haber dejado de estar por confirmar (otra persona la confirmó) entre la grilla y la lectura.
  const pendiente =
    vigente !== undefined &&
    estaPorConfirmar({
      ...vigente.montos,
      estadoMontos: vigente.monedaMontos === "USD" ? "por_confirmar" : "en_soles",
    });
  const componentes = vigente && Object.fromEntries(COMPONENTES_VENTA.map((c) => [c, vigente.montos[c]]));
  const soles = useVistaSolesVenta(
    clienteId,
    periodo,
    pendiente && venta.tipoCambio !== null && componentes ? { tipoCambio: venta.tipoCambio, montos: componentes } : null,
  );

  const convertir = decision === "convertir";
  const lista = pendiente && soles.estado === "lista" ? soles.montos : null;
  const puedeConfirmar = lista !== null && !ocupado && !rechazado && bloqueo === null;

  async function confirmar(): Promise<void> {
    if (enviando.current || !puedeConfirmar || datos === null) return;
    enviando.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await cambiarMonedaMontosVenta(clienteId, periodo, venta.id, { versionBase: datos.version, decision });
      if (r.ok) {
        alTerminar();
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      if (r.codigo === "version_obsoleta") releer();
      else setRechazado(true);
      alRechazo(r.status);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    enviando.current = false;
    setOcupado(false);
  }

  const titulo = convertir ? T.convertir : T.yaEnSoles;
  const clave = `${venta.serie}-${venta.numero}`;
  // «Convertir»: de los dólares guardados a los soles. «Ya están en soles»: de como cuenta hoy (convertida) a las cifras guardadas.
  const antes: MontosVentaDto | undefined = convertir ? vigente?.montos : (lista ?? undefined);
  const despues: MontosVentaDto | undefined = convertir ? (lista ?? undefined) : vigente?.montos;
  const mensaje = error ?? errorDeLectura ?? bloqueo;

  return (
    <DialogoVenta rol="alertdialog" ocupado={ocupado} alCerrar={alCancelar} focoInicial={() => cancelar.current}>
      <DialogTitle className="text-lg">{titulo}</DialogTitle>
      <p className="m-0 text-sm font-semibold">
        <span className="font-mono">{clave}</span>
        {venta.tipoCambio !== null && ` · ${T.tipoCambio(venta.tipoCambio)}`}
      </p>
      <p className="m-0 text-sm">{convertir ? T.explicacionConvertir : T.explicacionYaEnSoles}</p>
      {datos === null && errorDeLectura === null && (
        <p role="status" className="m-0 text-sm text-tinta-suave">
          {COR.cargandoVersiones}
        </p>
      )}
      {vigente !== undefined && !pendiente && <Alert tono="info">{T.yaConfirmada}</Alert>}
      {pendiente && venta.tipoCambio === null && <Alert tono="error">{T.sinTipoCambio}</Alert>}
      {soles.estado === "calculando" && (
        <p role="status" className="m-0 text-sm text-tinta-suave">
          {T.calculando}
        </p>
      )}
      {soles.estado === "error" && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="m-0 text-sm font-semibold text-error">
            {T.errorVista}
          </p>
          <Button variant="secundario" size="sm" onClick={soles.reintentar} className="max-lg:h-11">
            {T.reintentarVista}
          </Button>
        </div>
      )}
      {lista !== null && antes && despues && (
        // `shrink-0`: en una pantalla baja se desplaza el diálogo entero, no se aplasta la tabla.
        <div className="shrink-0">
          <Table aria-label={titulo}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="px-2">{T.casillero}</TableHead>
                <TableHead scope="col" className="whitespace-normal px-2 text-right">
                  {convertir ? T.antesDolares : T.antesHoy}
                </TableHead>
                <TableHead scope="col" className="whitespace-normal px-2 text-right">{T.despues}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {COLUMNAS_MONTO_VENTA.filter(
                (c) => c === "total" || !iguales(antes[c], "0.00") || !iguales(despues[c], "0.00"),
              ).map((c) => (
                <TableRow key={c}>
                  <TableHead scope="row" className="border-b-0 px-2 py-1.5 text-sm font-normal text-tinta">
                    {M.campos[c]}
                  </TableHead>
                  <TableCell numerico className="px-2 py-1.5">
                    {importeDeVersion(antes[c], convertir ? "USD" : "PEN")}
                  </TableCell>
                  <TableCell numerico className="px-2 py-1.5 font-semibold">
                    {importeDeVersion(despues[c], "PEN")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="m-0 text-xs text-tinta-suave">{T.sePuedeDeshacer}</p>
      {mensaje && <Alert tono="error">{mensaje}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!puedeConfirmar} onClick={() => void confirmar()} className="max-lg:h-11">
          {convertir ? T.confirmarConvertir : T.confirmarYaEnSoles}
        </Button>
        <Button ref={cancelar} variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
          {M.cancelar}
        </Button>
      </div>
    </DialogoVenta>
  );
}
