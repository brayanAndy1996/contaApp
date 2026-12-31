"use client";

import type { NotasDeVentaDto } from "@contapp/shared";
import { useRef, useState, type ReactNode } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_CORREGIR_VENTA as T,
  cambiarVersionVenta,
  importeDeVersion,
  useVersionesVenta,
} from "../../lib/corregir-venta";
import { conMiles, iguales } from "../../lib/montos-compras";
import { COLUMNAS_MONTO_VENTA, MENSAJES_VENTAS as M } from "../../lib/ventas";
import { Alert, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";

// «Poner en 0.00» y «Volver al original» (spec 059b, R-9; P-8). Al abrir leen `/versiones` y muestran antes → después con
// los montos del servidor; se confirma con la versión leída. Sirven desde la grilla y desde el diálogo de excluir (también
// el del previo, con la venta fuera de la página cargada).

/**
 * Diálogo de los que abre el menú «Más»: Radix atrapa el foco y cierra con Esc; como no tienen disparador propio, al cerrar
 * el foco vuelve a quien lo tenía al abrirse. Un clic fuera no lo cierra, para no perder lo escrito.
 */
export function DialogoVenta({
  rol = "dialog",
  ocupado = false,
  alCerrar,
  focoInicial,
  className,
  children,
}: {
  rol?: "dialog" | "alertdialog";
  /** Con una escritura en curso no se cierra. */
  ocupado?: boolean;
  alCerrar: () => void;
  /** Dónde empieza el foco; sin él, en el primer control. */
  focoInicial?: () => HTMLElement | null;
  className?: string;
  children: ReactNode;
}) {
  const origen = useRef<Element | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto && !ocupado) alCerrar();
      }}
    >
      <DialogContent
        mostrarCerrar={false}
        role={rol}
        aria-modal="true"
        aria-describedby={undefined}
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          origen.current ??= document.activeElement;
          const destino = focoInicial?.();
          if (!destino) return;
          e.preventDefault();
          destino.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const el = origen.current;
          if (el instanceof HTMLElement && el.isConnected) el.focus();
        }}
        className={className}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function VersionVentaDialogo({
  clienteId,
  periodo,
  ventaId,
  clave,
  accion,
  notas,
  bloqueo,
  alTerminar,
  alCancelar,
  alRechazo,
}: {
  clienteId: string;
  periodo: string;
  ventaId: string;
  /** `serie-número`. */
  clave: string;
  accion: "cero" | "original";
  /** Notas vigentes de la venta según la correlatividad ya cargada; solo se avisan al poner en 0.00 y no bloquean. */
  notas?: NotasDeVentaDto;
  /** Motivo del bloqueo del periodo, si se bloqueó con el diálogo abierto. */
  bloqueo: string | null;
  alTerminar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó la lectura o la escritura: la pantalla vuelve a pedir lo que muestra. */
  alRechazo: (status: number) => void;
}) {
  const { datos, error: errorDeLectura, releer } = useVersionesVenta(clienteId, periodo, ventaId, alRechazo);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  /** Tras un rechazo que no es de versión, repetir daría lo mismo. */
  const [rechazado, setRechazado] = useState(false);
  const enviando = useRef(false);
  const cancelar = useRef<HTMLButtonElement>(null);
  const titulo = `${accion === "cero" ? T.cero : T.volver} ${clave}`;

  const original = datos?.versiones[0];
  const vigente = datos?.versiones.find((v) => v.n === datos.version);
  const antes = vigente?.montos;
  const despues =
    accion === "original" ? original?.montos : antes && Object.fromEntries(COLUMNAS_MONTO_VENTA.map((c) => [c, "0.00"]));
  // 072: si alguna versión está en dólares, cada cifra dice en qué moneda está.
  const conSigno = datos?.versiones.some((v) => v.monedaMontos === "USD") ?? false;
  const monedaDespues = (accion === "original" ? original?.monedaMontos : vigente?.monedaMontos) ?? "PEN";
  const importe = (monto: string, moneda: "PEN" | "USD") => (conSigno ? importeDeVersion(monto, moneda) : conMiles(monto));
  const volveraADolares =
    accion === "original" && vigente?.monedaMontos === "PEN" && original?.monedaMontos === "USD";
  const puedeConfirmar = !ocupado && !rechazado && bloqueo === null && antes !== undefined;

  async function confirmar(): Promise<void> {
    if (enviando.current || !puedeConfirmar || datos === null) return;
    enviando.current = true;
    setOcupado(true);
    setError(null);
    try {
      const r = await cambiarVersionVenta(clienteId, periodo, ventaId, accion, datos.version);
      if (r.ok) {
        alTerminar();
        return;
      }
      if (r.status === 401) return;
      setError(r.mensaje);
      // Otra persona la cambió: se vuelven a leer los montos y se puede confirmar sobre lo nuevo.
      if (r.codigo === "version_obsoleta") releer();
      else setRechazado(true);
      alRechazo(r.status);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    enviando.current = false;
    setOcupado(false);
  }

  const mensaje = error ?? errorDeLectura ?? bloqueo;

  return (
    <DialogoVenta
      rol="alertdialog"
      ocupado={ocupado}
      alCerrar={alCancelar}
      focoInicial={() => cancelar.current}
    >
      <DialogTitle className="text-lg">{titulo}</DialogTitle>
      {accion === "cero" && (
        <p className="m-0 rounded-control border border-aviso-borde bg-aviso-fondo px-3.5 py-3 text-sm text-aviso">
          {T.avisoCero}
        </p>
      )}
      {accion === "cero" && notas && (
        <p className="m-0 break-words rounded-control border border-aviso-borde bg-aviso-fondo px-3.5 py-3 text-sm text-aviso">
          {T.notasCero(notas)}
        </p>
      )}
      {volveraADolares && (
        <p className="m-0 rounded-control border border-aviso-borde bg-aviso-fondo px-3.5 py-3 text-sm text-aviso">
          {T.volveraADolares}
          {/* Sin autor, la versión 1 vino del SIRE: esa no queda por confirmar. */}
          {original!.autor !== null && ` ${T.volveraPorConfirmar}`}
        </p>
      )}
      {datos === null && errorDeLectura === null && (
        <p role="status" className="m-0 text-sm text-tinta-suave">
          {T.cargandoVersiones}
        </p>
      )}
      {antes && despues && (
        // `shrink-0`: en una pantalla baja se desplaza el diálogo entero, no se aplasta la tabla.
        <div className="shrink-0">
          <Table aria-label={T.tablaAntesDespues}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="px-2">{T.monto}</TableHead>
                <TableHead scope="col" className="px-2 text-right">{T.antes}</TableHead>
                <TableHead scope="col" className="px-2 text-right">{T.despues}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {COLUMNAS_MONTO_VENTA.filter(
                (c) => c === "total" || !iguales(antes[c], "0.00") || !iguales(despues[c]!, "0.00"),
              ).map((c) => (
                <TableRow key={c}>
                  <TableHead scope="row" className="border-b-0 px-2 py-1.5 text-sm font-normal text-tinta">
                    {M.campos[c]}
                  </TableHead>
                  <TableCell numerico className="px-2 py-1.5">{importe(antes[c], vigente!.monedaMontos)}</TableCell>
                  <TableCell numerico className="px-2 py-1.5 font-semibold">{importe(despues[c]!, monedaDespues)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {mensaje && <Alert tono="error">{mensaje}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!puedeConfirmar} onClick={() => void confirmar()} className="max-lg:h-11">
          {M.confirmar}
        </Button>
        <Button ref={cancelar} variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
          {M.cancelar}
        </Button>
      </div>
    </DialogoVenta>
  );
}
