"use client";

import type { DecisionMonedaMontos, FilaCompraVista, MontosCompra } from "@contapp/shared";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { MENSAJES_COMPRAS as M, vistaSolesCompra, type ContextoCompras } from "../../lib/compras";
import { conMiles, iguales } from "../../lib/montos-compras";
import { useRestaurarFoco } from "../../lib/restaurar-foco";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, panelDialogo, velo } from "../ui";
import { comprobanteDe } from "./accion-compras";

// Confirmación de «Convertir a soles» y «Ya están en soles» (spec 072): muestra antes y después y no hace nada hasta
// que se confirma. Los montos en soles los calcula SIEMPRE el servidor (`vista-soles`, no escribe): aquí no se
// multiplica ni se suma. Sin esa vista no se puede confirmar. El mensaje vale para una compra o para varias.

const T = M.montosSoles;

/** Con muchas compras solo se calcula la vista de las primeras: a las demás se les aplica lo mismo. */
export const TOPE_VISTA_MONTOS = 10;

const COLUMNAS = [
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

const COLUMNAS_IGV = ["igvDg", "igvDgng", "igvDng"] as const;

const FOCALIZABLES = "button:not([disabled])";

type Vista =
  | { estado: "calculando" }
  | { estado: "error" }
  | { estado: "lista"; soles: ReadonlyMap<string, MontosCompra> };

interface Lado {
  signo: "S/" | "US$";
  montos: MontosCompra;
}

/** Antes y después de una compra. `soles` es la conversión del servidor (solo para las «por confirmar»). */
function ladosDe(
  fila: FilaCompraVista,
  decision: DecisionMonedaMontos,
  soles: MontosCompra | undefined,
): { antes: Lado; despues: Lado } {
  const guardado: Lado = { signo: "S/", montos: fila.montos };
  if (soles === undefined) return { antes: guardado, despues: guardado };
  const convertido: Lado = { signo: "S/", montos: soles };
  return decision === "convertir"
    ? { antes: { signo: "US$", montos: fila.montos }, despues: convertido }
    : // Hoy el resumen convierte estos montos; al confirmar cuentan tal como están guardados.
      { antes: convertido, despues: guardado };
}

const importe = (lado: Lado, columna: keyof MontosCompra) => `${lado.signo} ${conMiles(lado.montos[columna])}`;

export function ConfirmarMontos({
  contexto,
  decision,
  filas,
  seleccionadas = filas.length,
  alConfirmar,
  alCancelar,
}: {
  contexto: ContextoCompras;
  decision: DecisionMonedaMontos;
  /** Las compras que admiten la acción, tal como estaban al abrir: de aquí sale lo que se ve. */
  filas: readonly FilaCompraVista[];
  /** Cuántas había seleccionadas (para avisar de las que no cambian). */
  seleccionadas?: number;
  alConfirmar: () => void;
  alCancelar: () => void;
}) {
  const { clienteId, periodo } = contexto;
  const [intento, setIntento] = useState(0);
  const [vista, setVista] = useState<Vista>({ estado: "calculando" });
  const visibles = filas.slice(0, TOPE_VISTA_MONTOS);
  const clave = visibles.map((f) => `${f.id}:${f.version}`).join(",");
  const raiz = useRef<HTMLDivElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);

  useRestaurarFoco();
  useEffect(() => {
    cancelar.current?.focus();
  }, []);

  useEffect(() => {
    let vigente = true;
    setVista({ estado: "calculando" });
    const porConvertir = visibles.filter((f) => f.estadoMontos === "por_confirmar");
    void Promise.all(
      porConvertir.map(async (f) => {
        if (f.tipoCambio === null) return null;
        const montos: Partial<MontosCompra> = { ...f.montos };
        delete montos.total; // el total lo calcula el servidor
        const r = await vistaSolesCompra(clienteId, periodo, { moneda: "USD", tipoCambio: f.tipoCambio, montos });
        return r.ok ? ([f.id, r.datos.montos] as const) : null;
      }),
    ).then((resultados) => {
      if (!vigente) return;
      const soles = resultados.filter((r) => r !== null);
      setVista(
        soles.length === resultados.length
          ? { estado: "lista", soles: new Map(soles) }
          : { estado: "error" },
      );
    });
    return () => {
      vigente = false;
    };
    // `clave` resume las filas mostradas.
  }, [clienteId, periodo, clave, intento]);

  const titulo = decision === "convertir" ? T.convertir : T.yaEnSoles;
  const soloRevisadas = filas.every((f) => f.estadoMontos === "por_revisar");
  const explicacion =
    decision === "convertir"
      ? T.explicacionConvertir
      : soloRevisadas
        ? T.explicacionRevisada
        : T.explicacionYaEnSoles;
  const encabezadoAntes = decision === "convertir" ? T.antesDolares : soloRevisadas ? T.antes : T.antesHoy;
  const unica = filas.length === 1 ? filas[0]! : null;

  function alTeclear(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      alCancelar();
      return;
    }
    if (e.key !== "Tab" || !raiz.current) return;
    const lista = Array.from(raiz.current.querySelectorAll<HTMLElement>(FOCALIZABLES));
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    if (!primero || !ultimo) return;
    if (e.shiftKey && document.activeElement === primero) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  }

  let tabla = null;
  if (vista.estado === "lista") {
    const soles = vista.soles;
    if (unica) {
      const { antes, despues } = ladosDe(unica, decision, soles.get(unica.id));
      const columnas = COLUMNAS.filter(
        (c) => c === "total" || !iguales(antes.montos[c], "0.00") || !iguales(despues.montos[c], "0.00"),
      );
      tabla = (
        <Table aria-label={titulo}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="px-2">{T.casillero}</TableHead>
              <TableHead scope="col" className="whitespace-normal px-2 text-right">{encabezadoAntes}</TableHead>
              <TableHead scope="col" className="whitespace-normal px-2 text-right">{T.despues}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {columnas.map((c) => (
              <TableRow key={c}>
                <TableHead scope="row" className="border-b-0 px-2 py-1.5 text-sm font-normal text-tinta">
                  {M.casilleros[c]}
                </TableHead>
                <TableCell numerico className="px-2 py-1.5">{importe(antes, c)}</TableCell>
                <TableCell numerico className="px-2 py-1.5 font-semibold">{importe(despues, c)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    } else {
      // Varias: por compra, el IGV que tenga y el total (sin sumar nada en el navegador). En pantalla angosta el
      // importe baja debajo de su nombre para que «Antes» y «Después» se vean a la vez.
      const linea = (lado: Lado, c: keyof MontosCompra) => (
        <span key={c} className={`block ${c === "total" ? "" : "text-xs"}`}>
          {`${M.casilleros[c]} `}
          <span className="inline-block whitespace-nowrap">{importe(lado, c)}</span>
        </span>
      );
      const celda = (lado: Lado) => (
        <>
          {COLUMNAS_IGV.filter((c) => !iguales(lado.montos[c], "0.00")).map((c) => linea(lado, c))}
          {linea(lado, "total")}
        </>
      );
      tabla = (
        <Table aria-label={titulo}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="px-2">{M.columnas.comprobante}</TableHead>
              <TableHead scope="col" className="whitespace-normal px-2 text-right">{encabezadoAntes}</TableHead>
              <TableHead scope="col" className="whitespace-normal px-2 text-right">{T.despues}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibles.map((f) => {
              const { antes, despues } = ladosDe(f, decision, soles.get(f.id));
              return (
                <TableRow key={f.id}>
                  <TableHead scope="row" className="px-2 py-1.5 font-mono text-xs font-normal text-tinta">
                    {comprobanteDe(f)}
                  </TableHead>
                  <TableCell numerico className="whitespace-normal px-2 py-1.5">{celda(antes)}</TableCell>
                  <TableCell numerico className="whitespace-normal px-2 py-1.5 font-semibold">{celda(despues)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      );
    }
  }

  return createPortal(
    <div className={`${velo} flex items-center justify-center p-4`}>
      <div
        ref={raiz}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        onKeyDown={alTeclear}
        className={`${panelDialogo} max-h-[90vh] overflow-y-auto`}
      >
        <h3 className="m-0 font-titulo text-lg font-bold">{titulo}</h3>
        {unica && (
          <p className="m-0 text-sm font-semibold">
            <span className="font-mono">{comprobanteDe(unica)}</span>
            {unica.tipoCambio !== null && ` · ${T.tipoCambio(unica.tipoCambio)}`}
          </p>
        )}
        <p className="m-0 text-sm">{explicacion}</p>
        {seleccionadas > filas.length && (
          <p className="m-0 text-sm font-semibold">{T.soloAplica(filas.length, seleccionadas)}</p>
        )}
        {vista.estado === "calculando" && (
          <p role="status" className="m-0 text-sm text-tinta-suave">{T.calculando}</p>
        )}
        {vista.estado === "error" && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="m-0 text-sm font-semibold text-error">{T.errorVista}</p>
            <Button variant="secundario" size="sm" onClick={() => setIntento((n) => n + 1)} className="max-lg:h-11">
              {T.reintentarVista}
            </Button>
          </div>
        )}
        {tabla}
        {filas.length > visibles.length && (
          <p className="m-0 text-sm text-tinta-media">{T.mostradas(visibles.length, filas.length)}</p>
        )}
        <p className="m-0 text-xs text-tinta-suave">{T.sePuedeDeshacer}</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={vista.estado !== "lista"} onClick={alConfirmar} className="max-lg:h-11">
            {decision === "convertir" ? T.confirmarConvertir : T.confirmarYaEnSoles}
          </Button>
          <Button ref={cancelar} variant="secundario" onClick={alCancelar} className="max-lg:h-11">
            {M.cancelar}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
