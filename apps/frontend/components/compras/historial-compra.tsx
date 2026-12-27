"use client";

import type { DetalleCompra, MontosCompra, VersionCompraVista } from "@contapp/shared";
import { useEffect, useState } from "react";
import {
  MENSAJES_COMPRAS as M,
  motivoRegistrado,
  obtenerDetalleCompra,
  type ContextoCompras,
} from "../../lib/compras";
import { etiquetaAutor } from "../../lib/autor";
import { fechaCorta, fechaHoraLima } from "../../lib/fechas";
import { conMiles, iguales } from "../../lib/montos-compras";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui";
import { comprobanteDe } from "./accion-compras";

// Panel lateral «Historial» de una compra (spec 015, P-6, D-2). Solo lectura, desde `GET …/:compraId`: el valor
// original del SIRE frente al vigente, las versiones (autor, fecha y acción) y los hallazgos. Todo es texto: la
// razón social, el motivo y las explicaciones del SIRE los escapa React. Los montos son cadenas del servidor y
// solo se les da formato de miles; la comparación original/vigente usa `iguales`.

const COLUMNAS_MOSTRADAS = [
  "biDg",
  "igvDg",
  "biDgng",
  "igvDgng",
  "biDng",
  "igvDng",
  "noGravado",
  "isc",
  "icbper",
  "otrosTributos",
  "total",
] as const satisfies readonly (keyof MontosCompra)[];

/**
 * Spec 058b (R-11): lo que una versión cambió de la fecha y del tipo de cambio respecto de la anterior. Un servidor que no
 * los envía por versión no da líneas.
 */
function cambiosDe(antes: VersionCompraVista | undefined, ver: VersionCompraVista): string[] {
  if (!antes) return [];
  const lineas: string[] = [];
  if (antes.fecha !== undefined && ver.fecha !== undefined && antes.fecha !== ver.fecha) {
    lineas.push(`${M.columnas.fecha}: ${fechaCorta(antes.fecha)} → ${fechaCorta(ver.fecha)}`);
  }
  if (antes.tipoCambio !== undefined && ver.tipoCambio !== undefined && antes.tipoCambio !== ver.tipoCambio) {
    lineas.push(`${M.campos.tipoCambio}: ${antes.tipoCambio ?? M.sinDato} → ${ver.tipoCambio ?? M.sinDato}`);
  }
  return lineas;
}

export function HistorialCompra({
  contexto,
  compraId,
  alCerrar,
}: {
  contexto: ContextoCompras;
  compraId: string;
  alCerrar: () => void;
}) {
  const [detalle, setDetalle] = useState<DetalleCompra | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { clienteId, periodo } = contexto;

  useEffect(() => {
    // Si cambia la compra o se cierra el panel, la respuesta que llegue tarde se descarta.
    let vigente = true;
    setDetalle(null);
    setError(null);
    void obtenerDetalleCompra(clienteId, periodo, compraId).then((r) => {
      if (!vigente) return;
      if (r.ok) setDetalle(r.datos);
      else setError(r.mensaje);
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, periodo, compraId]);

  return (
    <aside
      aria-label={M.tituloHistorial}
      className="flex max-h-screen w-[28rem] max-w-[100vw] flex-col gap-3 overflow-auto border-l border-linea bg-hoja p-4 text-tinta shadow-flotante"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 font-titulo text-lg font-bold">{M.tituloHistorial}</h3>
        <Button variant="secundario" size="sm" onClick={alCerrar} className="max-lg:h-11">
          {M.cerrar}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {!error && detalle === null && (
        <p role="status" className="text-sm">
          {M.cargando}
        </p>
      )}

      {detalle && (
        <>
          <section className="flex flex-col gap-1 text-sm">
            <p className="font-mono font-medium">{comprobanteDe(detalle.vigente)}</p>
            <p className="font-mono">{detalle.vigente.proveedor.numero}</p>
            <p>{detalle.vigente.proveedor.razonSocial ?? ""}</p>
            {motivoRegistrado(detalle.vigente.motivo) && <p>{detalle.vigente.motivo}</p>}
            {detalle.vigente.moneda === "USD" && (
              <>
                {detalle.vigente.tipoCambio !== null && (
                  <p>{M.montosSoles.historialDolares(detalle.vigente.tipoCambio)}</p>
                )}
                <p className="font-semibold">{M.montosSoles.estado[detalle.vigente.estadoMontos]}</p>
                {detalle.versiones.some((v) => v.accion === "convertir_soles") && (
                  <p>{M.montosSoles.historialAntes}</p>
                )}
              </>
            )}
          </section>

          <Table aria-label={`${M.valorOriginal} / ${M.valorVigente}`}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="py-1.5" />
                <TableHead scope="col" className="py-1.5 text-right">
                  {M.valorOriginal}
                </TableHead>
                <TableHead scope="col" className="py-1.5 text-right">
                  {M.valorVigente}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {COLUMNAS_MOSTRADAS.map((c) => {
                const original = detalle.original.montos[c];
                const vigente = detalle.vigente.montos[c];
                const cambio = !iguales(original, vigente);
                return (
                  <TableRow key={c}>
                    <TableHead scope="row" className="border-b-0 py-1.5 text-sm font-normal text-tinta">
                      {M.casilleros[c]}
                    </TableHead>
                    <TableCell numerico className="py-1.5">
                      {conMiles(original)}
                    </TableCell>
                    <TableCell numerico className={`py-1.5 ${cambio ? "font-semibold" : ""}`}>
                      {conMiles(vigente)}
                      {cambio && <span className="ml-1 text-xs text-aviso">(cambió)</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <section aria-label={M.versiones} className="flex flex-col gap-1">
            <h4 className="m-0 text-sm font-semibold">{M.versiones}</h4>
            <ol className="flex flex-col gap-1 text-sm">
              {detalle.versiones.map((ver, i) => (
                <li key={ver.n} className="rounded-control border border-linea p-2">
                  <p>
                    {M.versionPor(
                      ver.n,
                      ver.usuarioId
                        ? etiquetaAutor(ver.autor)
                        : ver.accion === "historial"
                          ? M.accionesVersion.historial
                          : M.autorSire,
                      fechaHoraLima(ver.creadaEn),
                    )}
                  </p>
                  <p>
                    {M.accionesVersion[ver.accion]} · {M.casilleros.total}{" "}
                    {conMiles(ver.montos.total)}
                    {ver.excluida ? ` · ${M.excluida}` : ""}
                  </p>
                  {cambiosDe(detalle.versiones[i - 1], ver).map((linea) => (
                    <p key={linea}>{linea}</p>
                  ))}
                  {motivoRegistrado(ver.motivo) ? <p>{ver.motivo}</p> : ver.excluida && <p>{M.sinMotivo}</p>}
                </li>
              ))}
            </ol>
          </section>

          <section aria-label={M.tituloHallazgos} className="flex flex-col gap-1">
            <h4 className="m-0 text-sm font-semibold">{M.tituloHallazgos}</h4>
            {detalle.hallazgos.length === 0 ? (
              <p className="text-sm">{M.sinHallazgos}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {detalle.hallazgos.map((h) => (
                  <li key={h.regla} className="rounded-control border border-linea p-2">
                    <Badge tono="aviso" className="mr-2 h-auto whitespace-normal py-0.5">
                      {`${h.regla} · ${M.hallazgos[h.regla]}`}
                    </Badge>
                    {h.explicacion}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </aside>
  );
}
