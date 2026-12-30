"use client";

import {
  DESTINOS_COMPRA,
  type DecisionMonedaMontos,
  type DestinoCompra,
  type FilaCompraVista,
} from "@contapp/shared";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_COMPRAS as M,
  clasificarCompra,
  descartarCompra,
  masivaMonedaMontosCompras,
  mensajeDeRechazoMasivo,
  restaurarCompra,
  type ContextoCompras,
  type ResultadoCompras,
  type AccionCompraRespuesta,
} from "../../lib/compras";
import { destinoDe } from "../../lib/montos-compras";
import { Button, velo } from "../ui";
import { RecordarTrasClasificar } from "../reglas/recordar-tras-clasificar";
import { ConfirmarAccion } from "../ventas/confirmar-accion";
import {
  comprobanteDe,
  recargarTrasError,
  recargarTrasExito,
  type AlAvisar,
} from "./accion-compras";
import { useErrorAnunciado } from "./aviso-unico";
import { AceptarSugerencias, type HallazgosVigentes } from "./aceptar-sugerencia";
import { MENSAJES_DATOS_SUNAT } from "../../lib/datos-sunat";
import { ConfirmarMontos } from "./confirmar-montos";
import { MENSAJES_CORREGIR } from "../../lib/corregir-compra";
import { CorregirCompra } from "./corregir-compra";
import { EditarDatosSunat } from "./editar-datos-sunat";
import { ExcluirCompra } from "./excluir-compra";
import { admiteMontos } from "./montos-soles";

// Menú de acciones de una fila de compras (spec 015, D-7, D-10, D-11; HU-15, HU-17). Se enchufa en la grilla por
// `renderAcciones(fila)` (T10). Clasificar DG/DGNG/DNG, aceptar sugerencias, corregir fecha y tipo de cambio (058b),
// excluir, restaurar y descartar (solo en filas agregadas a mano). Sin `sire.clasificar` no se muestra nada; con `soloLectura` el botón queda deshabilitado
// con el motivo. Cada acción espera la respuesta del servidor y recarga la fila y el resumen: el navegador no calcula
// ni mueve montos.

type Panel = "aceptar" | "excluir" | "descartar" | "datos" | "corregir" | DecisionMonedaMontos | null;

// La celda de la grilla recorta su contenido (`overflow-hidden`) y su fila usa `transform`, que además es el bloque
// contenedor de todo lo `fixed`: el menú y las ventanas salen por un portal a `document.body` (T10), si no se verían
// cortados dentro de la fila. Los eventos de React siguen subiendo por el árbol de componentes.
function Ventana({ children }: { children: ReactNode }) {
  return createPortal(
    <div className={`${velo} flex items-center justify-center p-4`}>
      {children}
    </div>,
    document.body,
  );
}

/** Alto aproximado del menú: si no cabe debajo del botón, se abre hacia arriba. */
const ALTO_MENU = 315;
/** Lo que suman las dos acciones de montos en dólares (072). */
const ALTO_MENU_MONTOS = 90;
const ANCHO_MENU = 224;

/** Tolerancia (px) al comparar la caja del botón: el subpíxel no cuenta como movimiento. */
const TOLERANCIA_PX = 0.5;

/** El botón cambió de lugar respecto de cuando se abrió el menú. Sin caja inicial se asume que sí (se cierra). */
function botonSeMovio(inicial: DOMRect | null, actual: DOMRect): boolean {
  if (!inicial) return true;
  return (
    Math.abs(actual.top - inicial.top) > TOLERANCIA_PX ||
    Math.abs(actual.left - inicial.left) > TOLERANCIA_PX
  );
}

interface PosicionMenu {
  top?: number;
  bottom?: number;
  left: number;
  /** En una pantalla baja no cabe entero en ningún sentido: se desplaza por dentro. */
  maxHeight?: number;
}

export function AccionesFilaCompras({
  contexto,
  fila,
  alAvisar,
  vigentes,
}: {
  contexto: ContextoCompras;
  fila: FilaCompraVista;
  alAvisar?: AlAvisar;
  /** Spec 072: la lupa manda los hallazgos de su detalle, que pueden ser más nuevos que los de la fila. */
  vigentes?: HallazgosVigentes;
}) {
  const [abierto, setAbierto] = useState(false);
  const [posicion, setPosicion] = useState<PosicionMenu>({ left: 0 });
  const [panel, setPanel] = useState<Panel>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Spec 021: tras clasificar OK se ofrece «Recordar» con el destino elegido. `n` reinicia el aviso (y sus 10 s).
  const [recordar, setRecordar] = useState<{ n: number; destino: DestinoCompra } | null>(null);
  const { avisarError, rolDe } = useErrorAnunciado(alAvisar);
  const menu = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const cajaAlAbrir = useRef<DOMRect | null>(null);
  const comprobante = comprobanteDe(fila);

  useEffect(() => {
    if (abierto) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [abierto]);

  // El botón se deshabilita mientras guarda y el navegador deja el foco en `body` (RF-096, spec 018 T7a): al terminar
  // vuelve al botón, que está en la grilla o dentro de la lupa, para que Esc y las flechas sigan funcionando.
  const estabaOcupado = useRef(false);
  useEffect(() => {
    if (ocupado) {
      estabaOcupado.current = true;
      return;
    }
    if (!estabaOcupado.current) return;
    estabaOcupado.current = false;
    const activo = document.activeElement;
    if (activo === null || activo === document.body) boton.current?.focus();
  }, [ocupado]);

  // El menú es `fixed` y se posicionó con la caja del botón al abrirlo: si el botón se movió de verdad (la grilla o la
  // lupa se desplazaron) deja de apuntar a él y se cierra. Un `scroll` que no lo mueve no cierra nada: el navegador
  // entrega el de un desplazamiento previo (p. ej. el que hace el clic al traer el botón a la vista, o el de la
  // grilla virtualizada al asentarse) en el cuadro siguiente, ya abierto el menú (spec 018, T11d).
  useEffect(() => {
    if (!abierto) return;
    const cerrar = () => setAbierto(false);
    const alDesplazar = () => {
      const caja = boton.current?.getBoundingClientRect();
      if (!caja || botonSeMovio(cajaAlAbrir.current, caja)) cerrar();
    };
    window.addEventListener("scroll", alDesplazar, true);
    window.addEventListener("resize", cerrar);
    return () => {
      window.removeEventListener("scroll", alDesplazar, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);

  if (!contexto.permisos.clasificar) return null;

  const bloqueo = contexto.soloLectura;
  const destinoActual = fila.clasificada ? destinoDe(fila.montos) : null;

  const cerrarMenu = () => {
    setAbierto(false);
    boton.current?.focus();
  };

  async function ejecutar(
    pedir: () => Promise<ResultadoCompras<AccionCompraRespuesta>>,
    mensajeOk: string,
    destinoOk?: DestinoCompra,
  ): Promise<void> {
    if (ocupado) return;
    setError(null);
    setOcupado(true);
    try {
      const r = await pedir();
      if (r.ok) {
        await recargarTrasExito(contexto, fila.id);
        alAvisar?.(mensajeOk, "ok");
        if (destinoOk !== undefined) setRecordar((previo) => ({ n: (previo?.n ?? 0) + 1, destino: destinoOk }));
      } else {
        await recargarTrasError(contexto, fila.id, r);
        setError(r.mensaje);
        avisarError(r.mensaje);
      }
    } catch {
      setError(MENSAJES.errorGeneral);
      avisarError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  /** Spec 072: una sola compra por la ruta del lote; el rechazo llega en el informe, no como error HTTP. */
  async function cambiarMontos(decision: DecisionMonedaMontos): Promise<void> {
    if (ocupado) return;
    setError(null);
    setOcupado(true);
    try {
      const r = await masivaMonedaMontosCompras(contexto.clienteId, contexto.periodo, {
        items: [{ compraId: fila.id, versionBase: fila.version }],
        decision,
      });
      const rechazo = r.ok ? r.datos.rechazadas[0] : undefined;
      if (r.ok && !rechazo) {
        await recargarTrasExito(contexto, fila.id);
        alAvisar?.(decision === "convertir" ? M.montosSoles.convertida : M.montosSoles.confirmada, "ok");
      } else {
        const mensaje = rechazo ? mensajeDeRechazoMasivo(rechazo.codigo) : !r.ok ? r.mensaje : MENSAJES.errorGeneral;
        if (rechazo) await recargarTrasExito(contexto, fila.id);
        else if (!r.ok) await recargarTrasError(contexto, fila.id, r);
        setError(mensaje);
        avisarError(mensaje);
      }
    } catch {
      setError(MENSAJES.errorGeneral);
      avisarError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  const clasificar = (destino: DestinoCompra) => {
    cerrarMenu();
    void ejecutar(
      () =>
        clasificarCompra(contexto.clienteId, contexto.periodo, fila.id, {
          versionBase: fila.version,
          destino,
        }),
      M.compraClasificada,
      destino,
    );
  };

  const restaurar = () => {
    cerrarMenu();
    void ejecutar(
      () =>
        restaurarCompra(contexto.clienteId, contexto.periodo, fila.id, {
          versionBase: fila.version,
        }),
      M.compraRestaurada,
    );
  };

  const abrirPanel = (p: Exclude<Panel, null>) => {
    setAbierto(false);
    setPanel(p);
  };

  const cerrarPanel = () => {
    setPanel(null);
    boton.current?.focus();
  };

  const alTeclear = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      cerrarMenu();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(
      menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const i = items.findIndex((el) => el === document.activeElement);
    const paso = e.key === "ArrowDown" ? 1 : -1;
    items[(i + paso + items.length) % items.length]?.focus();
  };

  const item = (texto: string, alElegir: () => void) => (
    <button
      key={texto}
      type="button"
      role="menuitem"
      onClick={alElegir}
      className="w-full cursor-pointer rounded-control px-3 py-1.5 text-left text-sm text-tinta hover:bg-neutro-fondo focus:bg-neutro-fondo focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primario max-lg:min-h-11"
    >
      {texto}
    </button>
  );

  return (
    <div className="relative inline-block text-left">
      <Button
        ref={boton}
        variant="secundario"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-label={`${M.columnas.acciones} ${comprobante}`}
        disabled={bloqueo !== null || ocupado}
        title={bloqueo ?? undefined}
        onClick={() => {
          const alto = admiteMontos(fila, "ya_en_soles") ? ALTO_MENU + ALTO_MENU_MONTOS : ALTO_MENU;
          const caja = boton.current?.getBoundingClientRect();
          cajaAlAbrir.current = caja ?? null;
          if (caja) {
            const left = Math.max(8, Math.min(caja.right - ANCHO_MENU, window.innerWidth - ANCHO_MENU - 8));
            setPosicion(
              caja.bottom + alto > window.innerHeight && caja.top > alto
                ? { bottom: window.innerHeight - caja.top + 4, left, maxHeight: caja.top - 8 }
                : { top: caja.bottom + 4, left, maxHeight: window.innerHeight - caja.bottom - 8 },
            );
          }
          setAbierto((a) => !a);
        }}
        className="px-2 max-lg:h-11"
      >
        {ocupado ? M.guardando : M.columnas.acciones}
      </Button>

      {abierto && bloqueo === null && createPortal(
        <div
          ref={menu}
          role="menu"
          aria-label={`${M.columnas.acciones} ${comprobante}`}
          onKeyDown={alTeclear}
          style={{ position: "fixed", ...posicion }}
          className="z-50 flex w-56 flex-col overflow-y-auto rounded-control border border-linea bg-hoja p-1 text-tinta shadow-flotante"
        >
          {admiteMontos(fila, "convertir") && item(M.montosSoles.convertir, () => abrirPanel("convertir"))}
          {admiteMontos(fila, "ya_en_soles") && item(M.montosSoles.yaEnSoles, () => abrirPanel("ya_en_soles"))}
          {fila.excluida ? (
            item(M.restaurar, restaurar)
          ) : (
            <>
              {DESTINOS_COMPRA.filter((d) => d !== destinoActual).map((d) =>
                item(M.clasificarComo(M.destinos[d]), () => clasificar(d)),
              )}
              {(vigentes?.hallazgos ?? fila.hallazgos).length > 0 &&
                item(M.aceptarSugerencias, () => abrirPanel("aceptar"))}
              {item(MENSAJES_DATOS_SUNAT.editarDatos, () => abrirPanel("datos"))}
              {item(
                fila.moneda === "USD" ? MENSAJES_CORREGIR.menu : MENSAJES_CORREGIR.menuEnSoles,
                () => abrirPanel("corregir"),
              )}
              {item(M.excluir, () => abrirPanel("excluir"))}
            </>
          )}
          {fila.origen === "agregada" &&
            item(M.descartar, () => abrirPanel("descartar"))}
        </div>,
        document.body,
      )}

      {error && (
        <p role={rolDe(error)} className="mt-1 text-xs text-error">
          {error}
        </p>
      )}

      {recordar !== null &&
        createPortal(
          // Sale por un portal: la celda de la grilla recorta su contenido. No toma el foco (Alt+R lo acepta).
          <div className="fixed bottom-4 left-4 z-[60]">
            <RecordarTrasClasificar
              key={recordar.n}
              contexto={contexto}
              compraIds={[fila.id]}
              proveedor={fila.proveedor}
              destino={recordar.destino}
              alAvisar={alAvisar}
              alTerminar={() => setRecordar(null)}
            />
          </div>,
          document.body,
        )}

      {(panel === "convertir" || panel === "ya_en_soles") && (
        <ConfirmarMontos
          contexto={contexto}
          decision={panel}
          filas={[fila]}
          alConfirmar={() => {
            const decision = panel;
            setPanel(null);
            void cambiarMontos(decision);
          }}
          alCancelar={cerrarPanel}
        />
      )}
      {panel === "aceptar" && (
        <Ventana>
          <AceptarSugerencias
            contexto={contexto}
            fila={fila}
            vigentes={vigentes}
            alAvisar={alAvisar}
            alAceptar={(h) => {
              // Spec 025 (CA-10): R-STD sugiere DNG por perfil; «Recordar» lo vuelve regla del proveedor.
              if (h.regla === "R-STD") setRecordar((previo) => ({ n: (previo?.n ?? 0) + 1, destino: "DNG" }));
            }}
            alTerminar={cerrarPanel}
            alCancelar={cerrarPanel}
          />
        </Ventana>
      )}
      {panel === "datos" && (
        <Ventana>
          <EditarDatosSunat
            contexto={contexto}
            fila={fila}
            alAvisar={alAvisar}
            alTerminar={cerrarPanel}
            alCancelar={cerrarPanel}
          />
        </Ventana>
      )}
      {panel === "corregir" && (
        <Ventana>
          <CorregirCompra
            contexto={contexto}
            fila={fila}
            alAvisar={alAvisar}
            alTerminar={cerrarPanel}
            alCancelar={cerrarPanel}
          />
        </Ventana>
      )}
      {panel === "excluir" && (
        <Ventana>
          <ExcluirCompra
            contexto={contexto}
            fila={fila}
            alAvisar={alAvisar}
            alTerminar={cerrarPanel}
            alCancelar={cerrarPanel}
          />
        </Ventana>
      )}
      {panel === "descartar" && (
        <Ventana>
          <ConfirmarAccion
            mensaje={M.confirmarDescartar(comprobante)}
            ocupado={ocupado}
            alConfirmar={() => {
              setPanel(null);
              void ejecutar(
                () =>
                  descartarCompra(contexto.clienteId, contexto.periodo, fila.id, {
                    versionBase: fila.version,
                  }),
                M.compraDescartada,
              );
            }}
            alCancelar={cerrarPanel}
          />
        </Ventana>
      )}
    </div>
  );
}
