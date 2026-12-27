"use client";

import Link from "next/link";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import type {
  ExcluidaPrevioDto,
  PrevioArchivoDto,
  TrabajoVista,
  VersionArchivoDto,
} from "@contapp/shared";
import {
  MENSAJES_ARCHIVO as M,
  generarArchivo,
  listarVersionesArchivo,
  obtenerPrevioArchivo,
  type LibroArchivo,
} from "../../lib/archivos";
import { MENSAJES } from "../../lib/acceso";
import { useSecuencia } from "../../lib/secuencia";
import { Alert, Button, anilloFoco, enlace } from "../ui";
import { seguirTrabajos } from "../../lib/trabajos";
import { SeccionEnvio } from "../envios/seccion-envio";
import { PrevioArchivo } from "./previo-archivo";
import { VersionesArchivo } from "./versiones-archivo";

// Panel lateral «Generar archivo» (spec 012b, T14; D1, D2, D5, D9, P-2, P-4, P-7, P-10; CA-1, CA-9, CA-12).
// Muestra el previo del servidor (errores con enlace a la fila, avisos, resumen, «Provisional») y las versiones.
// «Generar» (solo con `sire.aprobar_generar`) envía el estado y la huella del previo VISTO (P-2) y sigue el
// trabajo; ante 409, 422 o un trabajo en error se vuelve a pedir el previo (P-10). Ver el previo y descargar
// piden `clientes.ver` (P-4). Ocultar el botón es comodidad: el backend vuelve a validar (RNF-007).
// Spec 032 (T12): debajo de las versiones va «Envío a SUNAT» (`SeccionEnvio`): estado del envío activo, historial y los
// botones de enviar, reenviar, aceptar y registrar preliminar (solo con `sire.enviar` y la escritura del estudio encendida).

/** Bajo este ancho (el `lg` de Tailwind) el panel cubriría la grilla: al ubicar una fila se cierra. */
const ANCHO_ANGOSTO = "(max-width: 1023px)";
/** Bajo 1400 px el panel en columna queda debajo de la grilla (020 D-10): al abrirlo hay que llevarlo a la vista. */
const ANCHO_SIN_COLUMNA = "(max-width: 1399px)";
const sinColumnaLateral = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(ANCHO_SIN_COLUMNA).matches;

const esPantallaAngosta = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(ANCHO_ANGOSTO).matches;

/**
 * Disposición (020 D-10): con `destino` el panel ocupa su propia columna junto a la grilla, que se encoge con su
 * desplazamiento propio. Bajo 1400 px no queda ancho útil para la grilla: el panel va debajo, a todo el ancho.
 * Sin `destino` (ventas) conserva el panel fijo a la derecha.
 */
const CLASE_PANEL_FIJO =
  "fixed inset-y-0 right-0 z-40 flex max-h-screen w-[30rem] max-w-full flex-col gap-4 overflow-auto border-l border-linea bg-hoja p-5 text-tinta shadow-flotante";
const CLASE_PANEL_COLUMNA =
  "flex max-h-[80vh] w-full min-w-0 flex-col gap-4 overflow-auto rounded-tarjeta border border-linea bg-hoja p-5 text-tinta shadow-tarjeta min-[1400px]:sticky min-[1400px]:top-4 min-[1400px]:max-h-[calc(100vh-2rem)] min-[1400px]:w-[30rem] min-[1400px]:shrink-0 min-[1400px]:self-start";

/**
 * P-3 (038): en celular «Generar archivo» queda fijo abajo, a todo el ancho y sobre la barra inferior del marco
 * (`--alto-barra-inferior`, que define el marco; sin ella, 0). Solo CSS: es el mismo botón, sin duplicado.
 */
const CLASE_BOTON_ABRIR =
  "max-md:fixed max-md:inset-x-4 max-md:bottom-[calc(var(--alto-barra-inferior,0px)+1rem)] max-md:z-30 max-md:h-12 max-md:shadow-flotante";

const ACTIVO: ReadonlySet<TrabajoVista["estado"]> = new Set(["en_cola", "ejecutando"]);

type Carga = "inactiva" | "cargando" | "lista" | "error";

export function PanelGenerar({
  clienteId,
  periodo,
  libro = "compras",
  puedeVer,
  puedeGenerar,
  recarga,
  alUbicarFila,
  alGenerado,
  alExcluir,
  alRestaurar,
  puedeEnviar = false,
  alEnvioCambiado,
  bloqueo = null,
  destino,
}: {
  clienteId: string;
  periodo: string;
  libro?: LibroArchivo;
  /** `clientes.ver`: sin él no se ofrece el panel. */
  puedeVer: boolean;
  /** `sire.aprobar_generar`: sin él no hay botón «Generar». */
  puedeGenerar: boolean;
  /** Cambia cuando la grilla, el resumen o el estado cambiaron: con el panel abierto se vuelve a pedir el previo. */
  recarga?: unknown;
  /** Ubica y resalta la fila en la grilla (enlace de cada error). */
  alUbicarFila?: (filaId: string) => void;
  /** El trabajo terminó bien: la página recarga el resumen y el estado. */
  alGenerado?: () => void;
  /**
   * Ventas (T15, D12): «Excluir» en un error `excluible`; sin esta función no hay botón (sin `sire.clasificar`).
   * `comprobante` sale del error del previo: la venta puede no estar en la página cargada de la grilla.
   */
  alExcluir?: (filaId: string, comprobante: string | null) => void;
  /** Ventas (T15, D12): «Restaurar» en una venta excluida; sin esta función no hay botón. */
  alRestaurar?: (excluida: ExcluidaPrevioDto) => void;
  /** Spec 032: `sire.enviar` (y cliente no archivado). Sin él se ve el estado del envío, pero ninguna acción. */
  puedeEnviar?: boolean;
  /** Spec 032: un envío nació o cambió de estado; la página recarga el resumen y el estado del periodo (puede quedar `enviado`). */
  alEnvioCambiado?: () => void;
  /** Motivo del bloqueo de las escrituras de ventas (`generado`, o `revisado` sin `sire.aprobar_generar`). */
  bloqueo?: string | null;
  /**
   * Contenedor (hermano de la grilla en una fila flex) donde se dibuja el panel. `undefined`: panel fijo a la derecha;
   * `null`: el contenedor aún no está montado y el panel no se dibuja.
   */
  destino?: HTMLElement | null;
}) {
  const [abierto, setAbierto] = useState(false);
  const [previo, setPrevio] = useState<PrevioArchivoDto | null>(null);
  const [versiones, setVersiones] = useState<VersionArchivoDto[]>([]);
  const [carga, setCarga] = useState<Carga>("inactiva");
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [trabajoId, setTrabajoId] = useState<string | null>(null);
  const [trabajo, setTrabajo] = useState<TrabajoVista | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const secuencia = useSecuencia();
  const botonAbrir = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const focoEnPanel = useRef(false);

  // Excluir o restaurar desde el panel quita del previo el botón que tenía el foco: pasa al título y no se pierde.
  useEffect(() => {
    if (focoEnPanel.current && document.activeElement === document.body) {
      tituloRef.current?.focus({ preventScroll: true });
    }
  }, [previo]);

  // Con `destino` y bajo 1400 px el panel se pinta debajo de la grilla, fuera de la vista: al abrirlo se
  // desplaza hasta él y el foco pasa a su título (038 T-final-d). Desde 1400 px va en su columna fija.
  useEffect(() => {
    if (!abierto || !destino || !sinColumnaLateral()) return;
    const panel = panelRef.current;
    if (!panel) return;
    if (typeof panel.scrollIntoView === "function") panel.scrollIntoView({ block: "start" });
    tituloRef.current?.focus({ preventScroll: true });
  }, [abierto, destino]);

  const cargar = useCallback(async () => {
    const id = secuencia.nueva();
    setCarga("cargando");
    setErrorCarga(null);
    try {
      const [p, v] = await Promise.all([
        obtenerPrevioArchivo(clienteId, periodo, libro),
        listarVersionesArchivo(clienteId, periodo, libro),
      ]);
      if (!secuencia.vigente(id)) return;
      if (!p.ok) {
        if (p.status !== 401) setErrorCarga(p.mensaje);
        setCarga("error");
        return;
      }
      if (!v.ok) {
        if (v.status !== 401) setErrorCarga(v.mensaje);
        setCarga("error");
        return;
      }
      setPrevio(p.datos);
      setVersiones(v.datos);
      setCarga("lista");
    } catch {
      if (!secuencia.vigente(id)) return;
      setErrorCarga(MENSAJES.errorGeneral);
      setCarga("error");
    }
    // `secuencia` es estable (solo envuelve un ref).
  }, [clienteId, periodo, libro]);

  // Con el panel abierto, el previo se pide al abrir y cada vez que la página avisa de un cambio.
  useEffect(() => {
    if (!abierto || !puedeVer) return;
    void cargar();
    return () => secuencia.invalidar();
  }, [abierto, puedeVer, cargar, recarga]);

  const alTerminar = useRef({ cargar, alGenerado });
  useEffect(() => {
    alTerminar.current = { cargar, alGenerado };
  });

  /** En pantallas angostas el panel taparía la fila: se cierra y la persona lo reabre con «Generar archivo». */
  const ubicar = (filaId: string) => {
    alUbicarFila?.(filaId);
    if (destino === undefined && esPantallaAngosta()) cerrar();
  };

  /** Cierra el panel y devuelve el foco al botón que lo abre (P-2, RF-096); sin desplazar la página. */
  function cerrar() {
    setAbierto(false);
    botonAbrir.current?.focus({ preventScroll: true });
  }

  // Sigue el trabajo de generación con el lector de 007b.
  useEffect(() => {
    if (!trabajoId) return;
    const control = new AbortController();
    let cerrado = false;
    const aplicar = (t: TrabajoVista) => {
      if (cerrado || t.id !== trabajoId) return;
      setTrabajo(t);
      if (ACTIVO.has(t.estado)) return;
      cerrado = true;
      control.abort();
      // Terminó (bien o mal): el previo vigente dice la causa y la última versión (P-10).
      if (t.estado === "completado") {
        setAviso(M.generacionCompletada);
        alTerminar.current.alGenerado?.();
      } else if (t.estado === "cancelado") {
        setAviso(M.generacionCancelada);
      } else {
        setError(M.generacionFallida);
      }
      void alTerminar.current.cargar();
    };
    void seguirTrabajos({
      alListar: (lista) => {
        const t = lista.find((x) => x.id === trabajoId);
        if (t) aplicar(t);
      },
      alEvento: aplicar,
      alError: () => undefined,
      senal: control.signal,
    });
    return () => {
      cerrado = true;
      control.abort();
    };
  }, [trabajoId]);

  async function generar() {
    if (!previo || enviando) return;
    const estadoVisto = previo.estado.estado;
    if (estadoVisto === "generado" || estadoVisto === "enviado") return;
    setEnviando(true);
    setAviso(null);
    setError(null);
    setTrabajo(null);
    setTrabajoId(null);
    try {
      const r = await generarArchivo(clienteId, periodo, libro, {
        estadoVisto,
        huella: previo.huella,
      });
      if (r.ok) {
        setTrabajoId(r.datos.trabajoId);
      } else if (r.status !== 401) {
        setError(r.recargar ? `${r.mensaje} ${M.seRecargo}` : r.mensaje);
        if (r.recargar) void cargar();
      }
    } finally {
      setEnviando(false);
    }
  }

  if (!puedeVer) return null;

  const ubicarPanel = (nodo: ReactElement) =>
    destino ? createPortal(nodo, destino) : nodo;

  // La versión vigente (la mayor) que el envío a SUNAT usa; sin versiones, `null`.
  const mayor = versiones.reduce<VersionArchivoDto | null>((m, v) => (m === null || v.version > m.version ? v : m), null);
  const vigente = mayor === null ? null : { id: mayor.id, provisional: mayor.provisional, sha256Zip: mayor.sha256Zip };

  const activo = trabajo !== null && ACTIVO.has(trabajo.estado);
  const esperando = trabajoId !== null && trabajo === null;
  const puedePulsar =
    previo !== null &&
    previo.generable &&
    previo.estado.estado !== "generado" &&
    previo.estado.estado !== "enviado" &&
    carga !== "cargando" &&
    !enviando &&
    !activo &&
    !esperando;

  return (
    <>
      <Button
        ref={botonAbrir}
        variant="secundario"
        aria-expanded={abierto}
        onClick={() => setAbierto((a) => !a)}
        className={`min-h-11 lg:min-h-10 ${CLASE_BOTON_ABRIR}`}
      >
        {M.abrir}
      </Button>
      {abierto && destino !== null && ubicarPanel(
        <aside
          ref={panelRef}
          aria-label={M.titulo}
          className={destino === undefined ? CLASE_PANEL_FIJO : CLASE_PANEL_COLUMNA}
          onFocus={() => {
            focoEnPanel.current = true;
          }}
          onBlur={(e) => {
            // Con `relatedTarget` nulo (el botón se deshabilitó o desapareció) el foco no se fue a otra parte.
            if (e.relatedTarget !== null) focoEnPanel.current = e.currentTarget.contains(e.relatedTarget);
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-1">
              <h3
                ref={tituloRef}
                tabIndex={-1}
                className={`m-0 scroll-mt-4 font-titulo text-lg font-bold ${anilloFoco}`}
              >
                {M.titulo}
              </h3>
              <p className="m-0 text-xs text-tinta-suave">{M.subtitulo(libro)}</p>
            </div>
            <Button variant="secundario" size="sm" onClick={cerrar} className="min-h-11 lg:min-h-8">
              {M.cerrar}
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            {carga === "cargando" && (
              <p role="status" className="m-0 text-sm text-tinta-suave">
                {M.cargando}
              </p>
            )}
            {carga === "error" && (
              <div className="flex flex-wrap items-center gap-3">
                <Alert tono="error" className="min-w-0 flex-1">
                  {errorCarga ?? M.errorCarga}
                </Alert>
                <Button variant="secundario" size="sm" onClick={() => void cargar()} className="min-h-11 lg:min-h-8">
                  {M.reintentar}
                </Button>
              </div>
            )}
            {error && <Alert tono="error">{error}</Alert>}
            {aviso && <Alert tono="ok">{aviso}</Alert>}
            {trabajo?.estado === "en_cola" && (
              <Alert tono="info">
                {trabajo.posicion === null
                  ? M.generacionEnColaSinPosicion
                  : M.generacionEnCola(trabajo.posicion)}
              </Alert>
            )}
            {trabajo?.estado === "ejecutando" && <Alert tono="info">{M.generacionEjecutando}</Alert>}
          </div>

          {previo !== null && (
            <>
              <PrevioArchivo
                previo={previo}
                libro={libro}
                alUbicarFila={alUbicarFila ? ubicar : undefined}
                alExcluir={
                  alExcluir &&
                  ((id) => alExcluir(id, previo.errores.find((e) => e.filaId === id)?.comprobante ?? null))
                }
                alRestaurar={alRestaurar}
                bloqueo={bloqueo}
              />

              <div className="flex flex-wrap items-center gap-3">
                {puedeGenerar ? (
                  <Button disabled={!puedePulsar} onClick={() => void generar()} className="min-h-11 lg:min-h-10">
                    {enviando || activo || esperando ? M.generando : M.generar}
                  </Button>
                ) : (
                  <p className="m-0 text-sm text-tinta-suave">{M.sinPermisoGenerar}</p>
                )}
                {trabajoId && (
                  <Link href="/trabajos" className={`text-sm ${enlace}`}>
                    {M.verTrabajos}
                  </Link>
                )}
              </div>

              <VersionesArchivo
                clienteId={clienteId}
                periodo={periodo}
                libro={libro}
                versiones={versiones}
                reabiertoTrasUltima={previo.reabiertoTrasUltima}
              />

              <SeccionEnvio
                clienteId={clienteId}
                periodo={periodo}
                libro={libro}
                puedeEnviar={puedeEnviar}
                estadoPeriodo={previo.estado.estado}
                version={vigente}
                sinCambios={previo.resumen.modificadas === 0 && previo.resumen.excluidas === 0 && previo.resumen.agregadas === 0}
                recarga={recarga}
                alCambio={() => {
                  void cargar();
                  alEnvioCambiado?.();
                }}
              />
            </>
          )}
        </aside>,
      )}
    </>
  );
}
