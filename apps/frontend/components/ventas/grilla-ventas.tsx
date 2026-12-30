"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { ColumnaVentaOpcional, VentaDto } from "@contapp/shared";
import { MENSAJES_CORREGIR_VENTA as COR, type AccionMenuVenta } from "../../lib/corregir-venta";
import { MENSAJES_DATOS_SUNAT as DS } from "../../lib/datos-sunat";
import { MENSAJES_LUPA_VENTA as LUPA } from "../../lib/lupa-ventas";
import {
  MENSAJES_VENTAS as M,
  NOMBRE_TIPO_COMPROBANTE,
  columnasVisiblesVenta,
  estaPorConfirmar,
  type ColumnaMontoVenta,
} from "../../lib/ventas";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  anilloFoco,
} from "../ui";

// Grilla de ventas del periodo (spec 013, D10; RF-052). Virtualizada a mano: solo se pintan las filas que
// caben en la ventana de desplazamiento más un margen, con filas de alto fijo y dos filas separadoras
// ocultas que conservan la altura total. Los montos y los textos del SIRE se muestran tal como llegan
// (React los escapa); aquí no se convierte, suma ni da formato a ningún monto.

const ALTO_FILA = 36;
const ALTO_VENTANA = 480;
const MARGEN_FILAS = 8;

/** Columnas que no son montos; los montos salen de `columnasVisiblesVenta`. */
const COLUMNAS_FIJAS = ["Tipo", "Comprobante", "Fecha", "Documento", "Moneda", "T. cambio"] as const;

// Alto fijo de 36 px (P-2): las celdas no llevan relleno vertical y los botones de fila son compactos.
const CELDA = "whitespace-nowrap px-2 py-0";
// Bajo 1024 px un pseudo-elemento amplía el área táctil a 44 px de alto sin cambiar el tamaño visual (P-2, regla 5).
const BOTON_FILA =
  "relative ml-2 h-7 px-2 text-xs max-lg:before:absolute max-lg:before:inset-x-0 max-lg:before:-inset-y-2 max-lg:before:min-h-11 max-lg:before:-translate-y-px max-lg:before:content-['']";

/**
 * Menú «Más» de la fila (spec 059b). El diálogo elegido se abre al cerrarse el menú, con el foco ya en «Más»: así queda
 * dentro del diálogo y vuelve al botón al cerrarlo.
 */
function MenuVenta({
  v,
  excluida,
  escribe,
  bloqueo,
  alAccion,
}: {
  v: VentaDto;
  excluida: boolean;
  /** `sire.clasificar` con el cliente activo: sin él solo se ofrece «Historial». */
  escribe: boolean;
  bloqueo: string | null;
  alAccion: (accion: AccionMenuVenta, v: VentaDto) => void;
}) {
  const boton = useRef<HTMLButtonElement>(null);
  const elegida = useRef<AccionMenuVenta | null>(null);
  const item = (accion: AccionMenuVenta, texto: string) => (
    <DropdownMenuItem
      disabled={accion !== "historial" && bloqueo !== null}
      onSelect={() => {
        elegida.current = accion;
      }}
      className="max-lg:min-h-11"
    >
      {texto}
    </DropdownMenuItem>
  );
  const conEscrituras = escribe && !excluida;
  // 072 (R-8, R-9): una por confirmar primero se confirma; sin tipo de cambio una venta en USD no se corrige.
  const porConfirmar = estaPorConfirmar(v);
  const corregible = !porConfirmar && (v.moneda === "PEN" || v.tipoCambio !== null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={boton}
          variant="secundario"
          aria-label={COR.mas(`${v.serie}-${v.numero}`)}
          className={`${BOTON_FILA} font-sans`}
        >
          {COR.masCorto}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(e) => {
          const accion = elegida.current;
          if (accion === null) return;
          elegida.current = null;
          e.preventDefault();
          boton.current?.focus();
          alAccion(accion, v);
        }}
      >
        {conEscrituras && porConfirmar && item("convertir", M.montosSoles.convertir)}
        {conEscrituras && porConfirmar && item("ya_en_soles", M.montosSoles.yaEnSoles)}
        {conEscrituras && corregible && item("corregir", COR.corregir)}
        {conEscrituras && item("cero", COR.cero)}
        {/* 072: convertida o confirmada no es «Corregida», pero tiene a qué volver. */}
        {conEscrituras && (v.puedeVolverAlOriginal ?? v.corregida) && item("original", COR.volver)}
        {item("historial", COR.historial)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FilaVenta({
  v,
  montos,
  alAbrirLupa,
  alQuitar,
  alExcluir,
  alRestaurar,
  alEditarDatos,
  alAccion,
  escribe,
  bloqueo,
  resaltada,
}: {
  v: VentaDto;
  montos: readonly ColumnaMontoVenta[];
  alAccion?: (accion: AccionMenuVenta, v: VentaDto) => void;
  escribe: boolean;
  alAbrirLupa?: (v: VentaDto) => void;
  alQuitar?: (v: VentaDto) => void;
  alExcluir?: (v: VentaDto) => void;
  alRestaurar?: (v: VentaDto) => void;
  alEditarDatos?: (v: VentaDto) => void;
  bloqueo: string | null;
  resaltada: boolean;
}) {
  // `exclusion` llega con 012b; un servidor anterior no la manda y la venta cuenta como no excluida.
  const exclusion = (v as { exclusion?: VentaDto["exclusion"] }).exclusion ?? null;
  const clave = `${v.serie}-${v.numero}`;
  const alternar = exclusion ? alRestaurar : alExcluir;
  const porConfirmar = estaPorConfirmar(v);
  // 072: el comprobante es en dólares; aquí se dice en qué moneda están los montos de la fila (sin TC no se sabe convertir).
  const rotuloMontos =
    v.moneda !== "USD" || (v.tipoCambio === null && !porConfirmar)
      ? null
      : porConfirmar
        ? M.montosSoles.celdaEnDolares
        : M.montosSoles.celdaEnSoles;
  return (
    <TableRow
      style={{ height: ALTO_FILA }}
      data-venta={v.id}
      data-resaltada={resaltada ? "true" : undefined}
      className={`${resaltada ? "bg-aviso-fondo hover:bg-aviso-fondo" : ""} ${exclusion ? "text-tinta-suave" : ""}`}
    >
      <TableCell className={CELDA} title={NOMBRE_TIPO_COMPROBANTE[v.tipo]}>
        {v.tipo}
      </TableCell>
      <TableCell className={`${CELDA} font-mono`}>
        {v.serie}-{v.numero}
        {alAbrirLupa && (
          <Button
            type="button"
            variant="secundario"
            aria-label={LUPA.abrir(clave)}
            title={LUPA.abrir(clave)}
            onClick={() => alAbrirLupa(v)}
            className={`${BOTON_FILA} font-sans`}
          >
            <Search aria-hidden />
          </Button>
        )}
        {v.origen === "manual" && (
          <Badge tono="neutro" className="ml-2 h-5 px-2 font-sans">
            Manual
          </Badge>
        )}
        {!v.cuadra && (
          <Badge tono="error" className="ml-2 h-5 px-2 font-sans">
            {M.noCuadra}
          </Badge>
        )}
        {porConfirmar && (
          <Badge tono="aviso" className="ml-2 h-5 px-2 font-sans" title={M.montosSoles.ayudaPorConfirmar}>
            {M.montosSoles.marca.por_confirmar}
          </Badge>
        )}
        {v.corregida && (
          <Badge tono="info" className="ml-2 h-5 px-2 font-sans">
            {COR.insigniaCorregida}
          </Badge>
        )}
        {v.igvNoCuadra && (
          <Badge tono="error" className="ml-2 h-5 px-2 font-sans">
            {COR.insigniaIgv}
          </Badge>
        )}
        {exclusion && (
          <Badge
            tono="aviso"
            className="ml-2 h-5 px-2 font-sans"
            title={M.motivoDeExclusion(exclusion.motivo)}
          >
            {M.marcaExcluida}
            {/* Una línea con ancho acotado: un motivo de 200 caracteres no ensancha la columna; completo en `title`. */}
            <span className="max-w-48 truncate font-normal">{M.motivoDeExclusion(exclusion.motivo)}</span>
          </Badge>
        )}
        {v.origen === "manual" && alQuitar && (
          <Button
            type="button"
            variant="secundario"
            disabled={bloqueo !== null}
            title={bloqueo ?? undefined}
            onClick={() => alQuitar(v)}
            className={`${BOTON_FILA} font-sans`}
          >
            {M.quitar}
          </Button>
        )}
        {alEditarDatos && (
          <Button
            type="button"
            variant="secundario"
            aria-label={`${DS.editarDatos} ${clave}`}
            title={bloqueo ?? DS.editarDatos}
            disabled={bloqueo !== null}
            onClick={() => alEditarDatos(v)}
            className={`${BOTON_FILA} font-sans`}
          >
            {DS.editarDatosCorto}
          </Button>
        )}
        {/* Un solo botón que cambia entre «Excluir» y «Restaurar»: así el foco sigue en la fila al recargar. */}
        {alternar && (
          <Button
            type="button"
            variant="secundario"
            aria-label={exclusion ? `${M.restaurar} ${clave}` : M.excluirComprobante(clave)}
            disabled={bloqueo !== null}
            title={bloqueo ?? undefined}
            onClick={() => alternar(v)}
            className={`${BOTON_FILA} font-sans`}
          >
            {exclusion ? M.restaurar : M.excluir}
          </Button>
        )}
        {alAccion && (
          <MenuVenta v={v} excluida={exclusion !== null} escribe={escribe} bloqueo={bloqueo} alAccion={alAccion} />
        )}
      </TableCell>
      <TableCell className={CELDA}>{v.fechaEmision}</TableCell>
      <TableCell className={`${CELDA} font-mono`}>
        {v.tipoDocContraparte ? `${v.tipoDocContraparte} ` : ""}
        {v.docContraparte}
      </TableCell>
      <TableCell className={CELDA}>
        <span className="block leading-4">{v.moneda}</span>
        {rotuloMontos !== null && (
          <span
            className={`block text-xs leading-4 ${porConfirmar ? "font-semibold text-aviso" : "text-tinta-suave"}`}
            title={M.montosSoles.estado[porConfirmar ? "por_confirmar" : "en_soles"]}
          >
            {rotuloMontos}
          </span>
        )}
      </TableCell>
      <TableCell numerico className={CELDA}>{v.tipoCambio ?? ""}</TableCell>
      {montos.map((c) => (
        <TableCell key={c} numerico className={CELDA}>
          {c === "total" && porConfirmar ? (
            <>
              <span className="block leading-4">{v[c]}</span>
              <span className="block text-xs font-semibold leading-4 text-aviso">{M.montosSoles.totalEnDolares}</span>
            </>
          ) : (
            v[c]
          )}
        </TableCell>
      ))}
    </TableRow>
  );
}

export function GrillaVentas({
  filas,
  alAbrirLupa,
  alQuitar,
  alExcluir,
  alRestaurar,
  alEditarDatos,
  alAccion,
  escribe = false,
  puedeExcluir,
  bloqueo = null,
  resaltada = null,
  columnasEnUso,
}: {
  filas: VentaDto[];
  /** Columnas opcionales con algún monto en el periodo entero (060a, del resumen); sin ellas no se muestran. */
  columnasEnUso?: readonly ColumnaVentaOpcional[];
  /** Lupa del comprobante (spec 034): un botón por fila; sin esta función no hay botón. */
  alAbrirLupa?: (v: VentaDto) => void;
  /** «Quitar» solo en las ventas de origen `manual` y solo si la pantalla lo pasa (`sire.clasificar`, cliente activo). */
  alQuitar?: (v: VentaDto) => void;
  /** «Excluir» (012b, D12) en las ventas para las que `puedeExcluir` dice sí; sin esta función no hay botón. */
  alExcluir?: (v: VentaDto) => void;
  /** «Restaurar» (012b) en las ventas excluidas; sin esta función no hay botón. */
  alRestaurar?: (v: VentaDto) => void;
  /** «Datos SUNAT» (spec 043, T8b): abre «Editar datos para SUNAT» de la fila; sin esta función no hay botón. */
  alEditarDatos?: (v: VentaDto) => void;
  /** Menú «Más» (059b): corregir, 0.00, volver al original e historial; sin esta función no hay menú. */
  alAccion?: (accion: AccionMenuVenta, v: VentaDto) => void;
  /** Con `sire.clasificar` y el cliente activo el menú ofrece las escrituras; si no, solo «Historial». */
  escribe?: boolean;
  /** Qué ventas se pueden excluir (059a: toda venta del SIRE); la excluida muestra «Restaurar». */
  puedeExcluir?: (v: VentaDto) => boolean;
  /** Motivo del bloqueo de las escrituras por el estado del periodo: los botones quedan deshabilitados con este texto. */
  bloqueo?: string | null;
  /** Id de la venta que hay que ubicar y resaltar. */
  resaltada?: string | null;
}) {
  const [desplazamiento, setDesplazamiento] = useState(0);
  const contenedor = useRef<HTMLDivElement>(null);
  const filaConFoco = useRef<string | null>(null);

  // Si la fila que tenía el foco desaparece (venta quitada), el foco pasa a la grilla y no se pierde en la página.
  useEffect(() => {
    const id = filaConFoco.current;
    if (id === null || filas.some((f) => f.id === id)) return;
    filaConFoco.current = null;
    if (document.activeElement === document.body) contenedor.current?.focus({ preventScroll: true });
  }, [filas]);

  // Ubicar una venta: se desplaza hasta su fila (alto fijo) y se resalta.
  useEffect(() => {
    if (resaltada === null) return;
    const i = filas.findIndex((f) => f.id === resaltada);
    if (i === -1 || contenedor.current === null) return;
    const destino = Math.max(0, i * ALTO_FILA - Math.floor(ALTO_VENTANA / 2));
    contenedor.current.scrollTop = destino;
    setDesplazamiento(destino);
    if (typeof contenedor.current.scrollIntoView === "function") {
      contenedor.current.scrollIntoView({ block: "nearest" });
    }
  }, [resaltada, filas]);

  const inicio = Math.max(
    0,
    Math.floor(desplazamiento / ALTO_FILA) - MARGEN_FILAS,
  );
  const fin = Math.min(
    filas.length,
    Math.ceil((desplazamiento + ALTO_VENTANA) / ALTO_FILA) + MARGEN_FILAS,
  );
  const visibles = filas.slice(inicio, fin);
  const montos = columnasVisiblesVenta(columnasEnUso);
  const columnas = [...COLUMNAS_FIJAS, ...montos.map((c) => M.campos[c])];

  return (
    <>
    {filas.some((f) => f.moneda === "USD") && (
      <p className="m-0 text-sm text-tinta-suave">
        {M.montosSoles.notaLista}
        {filas.some(estaPorConfirmar) && ` ${M.montosSoles.notaPorConfirmar}`}
      </p>
    )}
    <div
      ref={contenedor}
      tabIndex={0}
      onFocus={(e) => {
        filaConFoco.current = e.target.closest("tr")?.dataset.venta ?? null;
      }}
      onScroll={(e) => setDesplazamiento(e.currentTarget.scrollTop)}
      style={{ maxHeight: ALTO_VENTANA }}
      className={`overflow-auto rounded-control border border-linea bg-hoja ${anilloFoco}`}
    >
      <Table desplazable={false}>
        <caption className="sr-only">{M.tablaVentas}</caption>
        <TableHeader className="sticky top-0 z-10 shadow-[0_1px_0_var(--color-linea)]">
          <TableRow className="hover:bg-hoja-alterna">
            {columnas.map((c, i) => (
              <TableHead
                key={c}
                scope="col"
                className={`${CELDA} py-2 ${i >= 5 ? "text-right" : ""}`}
              >
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {inicio > 0 && (
            <tr aria-hidden="true" style={{ height: inicio * ALTO_FILA }}>
              <td colSpan={columnas.length} />
            </tr>
          )}
          {visibles.map((v) => (
            <FilaVenta
              key={v.id}
              v={v}
              montos={montos}
              alAbrirLupa={alAbrirLupa}
              alQuitar={alQuitar}
              alExcluir={alExcluir && (!puedeExcluir || puedeExcluir(v)) ? alExcluir : undefined}
              alRestaurar={alRestaurar}
              alEditarDatos={alEditarDatos}
              alAccion={alAccion}
              escribe={escribe}
              bloqueo={bloqueo}
              resaltada={v.id === resaltada}
            />
          ))}
          {fin < filas.length && (
            <tr
              aria-hidden="true"
              style={{ height: (filas.length - fin) * ALTO_FILA }}
            >
              <td colSpan={columnas.length} />
            </tr>
          )}
          {filas.length === 0 && (
            <TableRow>
              <TableCell colSpan={columnas.length} className="px-2 py-3 text-tinta-suave">
                {M.sinVentas}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
    </>
  );
}
