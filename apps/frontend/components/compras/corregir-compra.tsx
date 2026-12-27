"use client";

import {
  corregirCompraSchema,
  vistaCorregirCompraSchema,
  type EleccionSolesCompra,
  type FilaCompraVista,
  type MontosCompra,
  type VistaCorregirCompra,
  type VistaCorregirRespuesta,
} from "@contapp/shared";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_COMPRAS as M, type ContextoCompras } from "../../lib/compras";
import { MENSAJES_CORREGIR as T, corregirCompra, useVistaCorregir } from "../../lib/corregir-compra";
import { fechaCorta } from "../../lib/fechas";
import { conMiles, iguales } from "../../lib/montos-compras";
import { cn } from "../../lib/utils";
import {
  Alert,
  Button,
  Input,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  panelDialogo,
} from "../ui";
import { comprobanteDe, recargarTrasError, recargarTrasExito, type AlAvisar } from "./accion-compras";
import { useErrorAnunciado } from "./aviso-unico";

// Diálogo «Corregir fecha y tipo de cambio» de una compra (spec 058b, B7; R-5 a R-9). Viaja solo lo que difiere de la fila y
// `soles` solo cuando la vista pidió elegir; no se guarda sin una vista al día y, si toca, sin la elección. Los montos se
// muestran tal como llegan del servidor. El diálogo se ancla arriba: la tabla aparece y desaparece sin mover los campos.

type Motivo = NonNullable<VistaCorregirRespuesta["eleccion"]>;

/** La elección vale para la versión de la fila y el tipo de cambio con que se hizo: con otro, se vuelve a preguntar. */
interface Elegido {
  version: number;
  tipoCambio: string;
  motivo: Motivo;
  soles: EleccionSolesCompra;
}

const ELECCIONES = ["convertir", "mantener"] as const satisfies readonly EleccionSolesCompra[];

const CASILLEROS = [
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

const mismoTc = (escrito: string, deLaFila: string | null): boolean =>
  deLaFila !== null && iguales(escrito.trim(), deLaFila);

/** Guarda del foco: al llegar aquí con Tab, vuelve al otro extremo del diálogo. */
const FOCALIZABLES = "input:not([disabled]), button:not([disabled])";

export function CorregirCompra({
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
  const enDolares = fila.moneda === "USD";
  const comprobante = comprobanteDe(fila);
  const titulo = `${enDolares ? T.menu : T.menuEnSoles} ${comprobante}`;

  // `null`: el campo sigue a la fila (si otra persona la cambia, muestra lo nuevo y no lo reenvía).
  const [fechaEscrita, setFechaEscrita] = useState<string | null>(null);
  const [tcEscrito, setTcEscrito] = useState<string | null>(null);
  const [base, setBase] = useState(fila);
  if (base.version !== fila.version) {
    setBase(fila);
    if (fechaEscrita === base.fecha) setFechaEscrita(null);
    if (tcEscrito !== null && mismoTc(tcEscrito, base.tipoCambio)) setTcEscrito(null);
  }
  const fecha = fechaEscrita ?? fila.fecha;
  const tc = tcEscrito ?? fila.tipoCambio ?? "";

  // Solo lo que difiere de la fila («3.7» y «3.700» son el mismo tipo de cambio).
  const cambios: { fecha?: string; tipoCambio?: string } = {};
  if (fecha !== "" && fecha !== fila.fecha) cambios.fecha = fecha;
  if (enDolares && tc.trim() !== "" && !mismoTc(tc, fila.tipoCambio)) cambios.tipoCambio = tc.trim();

  const [elegido, setElegido] = useState<Elegido | null>(null);
  const vigente =
    elegido !== null &&
    elegido.version === fila.version &&
    cambios.tipoCambio !== undefined &&
    iguales(elegido.tipoCambio, cambios.tipoCambio)
      ? elegido
      : null;

  const falta =
    fecha === "" ? T.faltaFecha : enDolares && fila.tipoCambio !== null && tc.trim() === "" ? T.faltaTc : null;
  const armado =
    falta === null && Object.keys(cambios).length > 0
      ? vistaCorregirCompraSchema.safeParse(vigente ? { ...cambios, soles: vigente.soles } : cambios)
      : null;
  const cuerpo: VistaCorregirCompra | null = armado?.success ? armado.data : null;
  const noValido =
    armado && !armado.success
      ? armado.error.issues.some((i) => i.path[0] === "tipoCambio")
        ? T.tcNoValido
        : M.errores.solicitud_invalida!
      : null;
  const errorLocal = falta ?? noValido;

  const vista = useVistaCorregir(contexto.clienteId, contexto.periodo, fila, cuerpo);
  const lista = vista.estado === "lista" ? vista.vista : null;
  const motivo = lista?.eleccion ?? vigente?.motivo ?? null;

  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);
  const { avisarError, rolDe } = useErrorAnunciado(alAvisar);
  const raiz = useRef<HTMLFormElement>(null);
  const campoFecha = useRef<HTMLInputElement>(null);
  const alerta = useRef<HTMLParagraphElement>(null);
  const ids = useId();

  const bloqueo = fila.excluida ? M.errores.fila_excluida! : contexto.soloLectura;
  const puedeGuardar = !ocupado && bloqueo === null && lista !== null && lista.despues !== null;

  useEffect(() => {
    campoFecha.current?.focus();
  }, []);

  useEffect(() => {
    alerta.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);

  // La compra ya no existe: lo que se ve quedó viejo, aunque no se haya intentado guardar.
  const errorDeVista = vista.estado === "error" ? vista.error : null;
  useEffect(() => {
    if (errorDeVista?.status !== 404) return;
    avisarError(errorDeVista.mensaje);
    void recargarTrasError(contexto, fila.id, errorDeVista);
    // Una vez por respuesta.
  }, [errorDeVista]);

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (enviando.current || !puedeGuardar || cuerpo === null) return;
    const datos = corregirCompraSchema.safeParse({ versionBase: fila.version, ...cuerpo });
    if (!datos.success) {
      setError(M.datosInvalidos);
      return;
    }
    enviando.current = true;
    setError(null);
    setOcupado(true);
    // «Guardar» se deshabilita y perdería el foco: se queda en el diálogo para que Esc siga funcionando.
    raiz.current?.focus({ preventScroll: true });
    try {
      const r = await corregirCompra(contexto.clienteId, contexto.periodo, fila.id, datos.data);
      if (r.ok) {
        await recargarTrasExito(contexto, fila.id);
        alAvisar?.(T.corregida, "ok");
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
    enviando.current = false;
    setOcupado(false);
  }

  const extremo = (cual: "primero" | "ultimo") => {
    const elementos = Array.from(raiz.current?.querySelectorAll<HTMLElement>(FOCALIZABLES) ?? []);
    elementos[cual === "primero" ? 0 : elementos.length - 1]?.focus();
  };

  function alTeclear(e: KeyboardEvent<HTMLFormElement>): void {
    // El diálogo sale por un portal, pero sus eventos suben hasta la grilla: que no muevan celdas ni cierren la lupa.
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (!ocupado) alCancelar();
    } else if (e.key === "Tab" && e.shiftKey && e.target === raiz.current) {
      e.preventDefault();
      extremo("ultimo");
    }
  }

  const escribir = (poner: (v: string) => void, valor: string) => {
    poner(valor);
    setError(null);
  };

  return (
    <form
      ref={raiz}
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      tabIndex={-1}
      onSubmit={(e) => void enviar(e)}
      onKeyDown={alTeclear}
      noValidate
      className={cn(
        panelDialogo,
        "top-4 max-w-xl translate-y-0 gap-3 max-sm:p-4 sm:top-[6dvh] sm:max-h-[calc(94dvh-16px)]",
      )}
    >
      <span tabIndex={0} onFocus={() => extremo("ultimo")} className="sr-only" />
      <h3 className="m-0 font-titulo text-lg font-semibold text-tinta">{titulo}</h3>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label>
            {M.campos.fecha}
            <Input
              ref={campoFecha}
              type="date"
              value={fecha}
              onChange={(e) => escribir(setFechaEscrita, e.target.value)}
              disabled={ocupado}
              aria-invalid={falta === T.faltaFecha}
              aria-describedby={`${ids}-fecha`}
              className="max-lg:h-11"
            />
          </Label>
          <p id={`${ids}-fecha`} className="m-0 text-xs text-tinta-suave">
            {T.ahora(fechaCorta(fila.fecha))}. {T.rangoFecha}
          </p>
        </div>
        {enDolares && (
          <div className="flex flex-col gap-1">
            <Label>
              {M.campos.tipoCambio}
              <Input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={tc}
                onChange={(e) => escribir(setTcEscrito, e.target.value)}
                disabled={ocupado}
                aria-invalid={falta === T.faltaTc || noValido === T.tcNoValido}
                aria-describedby={`${ids}-tc`}
                className="max-lg:h-11"
              />
            </Label>
            <p id={`${ids}-tc`} className="m-0 text-xs text-tinta-suave">
              {T.ahora(fila.tipoCambio ?? T.sinTc)}. {T.rangoTc}
            </p>
          </div>
        )}
      </div>

      {errorLocal && (
        <p role="alert" className="m-0 text-sm font-medium text-error">
          {errorLocal}
        </p>
      )}

      {motivo && (
        <fieldset disabled={ocupado} className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-semibold">{T.pregunta[motivo]}</legend>
          {ELECCIONES.map((soles) => (
            <label key={soles} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm lg:min-h-8">
              <input
                type="radio"
                name={`${ids}-soles`}
                checked={vigente?.soles === soles}
                onChange={() => {
                  if (cambios.tipoCambio === undefined) return;
                  setElegido({ version: fila.version, tipoCambio: cambios.tipoCambio, motivo, soles });
                  setError(null);
                }}
                className="size-4 shrink-0 accent-primario"
              />
              {T.opciones[motivo][soles]}
            </label>
          ))}
        </fieldset>
      )}

      {vista.estado === "calculando" && (
        <p role="status" className="m-0 text-sm text-tinta-suave">
          {T.calculando}
        </p>
      )}
      {errorDeVista && (
        <div className="flex flex-wrap items-center gap-2">
          <p role={rolDe(errorDeVista.mensaje)} className="m-0 text-sm font-semibold text-error">
            {errorDeVista.mensaje}
          </p>
          {/* Con un 4xx, repetir la misma petición daría lo mismo. */}
          {(errorDeVista.status < 400 || errorDeVista.status >= 500) && (
            <Button
              variant="secundario"
              size="sm"
              onClick={() => {
                raiz.current?.focus({ preventScroll: true });
                vista.reintentar();
              }}
              className="max-lg:h-11"
            >
              {M.reintentar}
            </Button>
          )}
        </div>
      )}

      {lista?.avisos.includes("revisa_tipo_cambio") && <Alert tono="aviso" role="status">{T.revisaTc}</Alert>}
      {lista?.avisos.includes("igv_no_cuadra") && (
        <Alert tono="aviso" role="status">
          {cambios.fecha === undefined ? T.igvPorTc : T.igvPorFecha}
        </Alert>
      )}

      {lista?.despues && <TablaCorreccion antes={lista.antes.montos} despues={lista.despues.montos} dolares={lista.dolares} />}
      {lista?.despues && lista.dolares && fila.tipoCambio === null && (
        <p className="m-0 text-xs text-tinta-suave">{T.antesEnDolares}</p>
      )}
      {lista?.despues && fila.estadoMontos === "por_confirmar" && (
        <p className="m-0 text-xs text-tinta-suave">{T.siguenEnDolares}</p>
      )}

      {(error ?? bloqueo) && (
        <p ref={alerta} role={rolDe(error ?? bloqueo)} className="m-0 text-sm font-medium text-error">
          {error ?? bloqueo}
        </p>
      )}
      <p className="m-0 text-xs text-tinta-suave">{T.sePuedeDeshacer}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!puedeGuardar} className="max-lg:h-11">
          {ocupado ? M.guardando : M.guardar}
        </Button>
        <Button variant="secundario" onClick={alCancelar} disabled={ocupado} className="max-lg:h-11">
          {M.cancelar}
        </Button>
      </div>
      <span tabIndex={0} onFocus={() => extremo("primero")} className="sr-only" />
    </form>
  );
}

/** Casillero, dólares (si los soles se recalculan), antes y después. Solo las filas con algún monto, y el total. */
function TablaCorreccion({
  antes,
  despues,
  dolares,
}: {
  antes: MontosCompra;
  despues: MontosCompra;
  dolares: MontosCompra | null;
}) {
  const columnas = [antes, despues, dolares].filter((m) => m !== null);
  const filas = CASILLEROS.filter((c) => c === "total" || columnas.some((m) => !iguales(m[c], "0.00")));
  const cabeza = "px-1.5 text-right sm:px-3";
  const celda = "px-1.5 py-1.5 max-sm:text-xs sm:px-3";
  return (
    // `shrink-0`: en una pantalla baja se desplaza el diálogo entero, no se aplasta la tabla.
    <div className="shrink-0">
      <Table aria-label={T.tabla}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="px-1.5 sm:px-3">{T.casillero}</TableHead>
            {dolares && <TableHead scope="col" className={cabeza}>{T.dolares}</TableHead>}
            <TableHead scope="col" className={cabeza}>{T.antes}</TableHead>
            <TableHead scope="col" className={cabeza}>{T.despues}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filas.map((c) => (
            <TableRow key={c}>
              <TableHead scope="row" className="border-b-0 px-1.5 py-1.5 text-sm font-normal text-tinta max-sm:text-xs sm:px-3">
                {M.casilleros[c]}
              </TableHead>
              {dolares && <TableCell numerico className={celda}>{conMiles(dolares[c])}</TableCell>}
              <TableCell numerico className={celda}>{conMiles(antes[c])}</TableCell>
              <TableCell numerico className={cn(celda, "font-semibold")}>{conMiles(despues[c])}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
