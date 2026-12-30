"use client";

import type { DetalleLupa, FilaCompraVista } from "@contapp/shared";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CircleAlert } from "lucide-react";
import { MENSAJES_COMPRAS as M, type ContextoCompras } from "../../lib/compras";
import { cn } from "../../lib/utils";
import {
  MENSAJES_LUPA as L,
  obtenerDetalleLupa,
} from "../../lib/lupa-compras";
import { destinoDe } from "../../lib/montos-compras";
import { MENSAJES_REGLAS as R, ofreceRecordar } from "../../lib/reglas";
import {
  RecordarTrasClasificar,
  destinoRecordable,
} from "../reglas/recordar-tras-clasificar";
import { comprobanteDe, recargarTrasExito, type AlAvisar } from "./accion-compras";
import { AccionesFilaCompras } from "./acciones-fila-compras";
import { AceptarSugerencias, type HallazgosVigentes } from "./aceptar-sugerencia";
import { CabeceraLupaCompra } from "./cabecera-lupa";
import { ArmazonLupa } from "../lupa/armazon-lupa";
import { ComparacionXml } from "../lupa/comparacion-xml";
import { ItemsXml } from "../lupa/items-xml";
import { EstadoXmlLupa, bloqueoDeXml } from "./estado-xml";
import { SubirXml } from "./subir-xml";
import { Senales } from "../gastos/senales";
import { HistorialCompra } from "./historial-compra";
import {
  Alert,
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  velo,
} from "../ui";

// El armazón del modal (foco, ← → Esc) vive en `../lupa/armazon-lupa` desde la spec 034 (D-6); aquí queda lo propio
// de compras.
// Lupa del comprobante (spec 016, T15; HU-20, CA-14 a CA-17; RF-091 a RF-097). Modal accesible (`aria-modal`, foco
// atrapado, Esc cierra) con cabecera, estado del XML, ítems, comparación SIRE y XML, hallazgos y sugerencia, las
// acciones de 015 y el historial de la compra y del proveedor. Todo sale de `GET …/:compraId/detalle`, validado con
// `detalleLupaSchema`; los textos del XML y del SIRE se pintan como texto. Teclado: ← → recorren el orden que tenía
// la grilla (`orden`, lo entrega ella al abrir), Enter abre la aceptación de la sugerencia visible (y Enter de nuevo
// la acepta), Esc cierra. Al cerrar se recarga la fila. Las acciones usan las mismas rutas y mensajes (409/422) que
// la grilla y quedan deshabilitadas según `soloLectura`.

/** Ventana encima de la lupa (sale por un portal: las acciones de 015 también lo hacen). */
function Ventana({ children }: { children: ReactNode }) {
  return createPortal(
    <div className={cn(velo, "flex items-center justify-center p-4")}>
      {children}
    </div>,
    document.body,
  );
}

interface EstadoDetalle {
  id: string;
  datos: DetalleLupa | null;
  error: string | null;
  /** La petición (fila y recarga) que respondió bien con `datos`; `null` si la última falló. */
  al: string | null;
}

export function LupaCompra({
  contexto,
  filas,
  orden,
  compraId,
  alCambiar,
  alCerrar,
  alAvisarDe,
  alEditar,
  alRevisarFila,
  subir,
}: {
  contexto: ContextoCompras;
  /** Las compras cargadas: de aquí sale la versión que usan las acciones; los hallazgos, del detalle (072). */
  filas: readonly FilaCompraVista[];
  /** Ids en el orden en que la grilla los mostraba al abrir la lupa. */
  orden: readonly string[];
  compraId: string;
  alCambiar: (id: string) => void;
  alCerrar: () => void;
  /** Aviso de una acción de la fila (la página lo anota para «Deshacer»). */
  alAvisarDe?: (fila: FilaCompraVista) => AlAvisar;
  /**
   * «Editar» (P-3): la lupa se cierra y la grilla abre esta compra en edición, con la edición de 015. Sin esta función
   * no se ofrece el botón.
   */
  alEditar?: (id: string) => void;
  /**
   * Recarga la fila al cerrar o al pasar a editar. La página, además, actualiza resumen y pie si la fila cambió (058a
   * T14b); sin esta función solo se recarga la fila.
   */
  alRevisarFila?: (id: string) => Promise<void>;
  /** «Subir XML» (T16): se ofrece cuando el XML no está disponible. */
  subir?: (alSubido: () => void) => ReactNode;
}) {
  const { clienteId, periodo } = contexto;
  const fila = filas.find((f) => f.id === compraId) ?? null;
  const revisarFila = alRevisarFila ?? contexto.recargarFila;
  const version = fila?.version;
  const raiz = useRef<HTMLDivElement>(null);

  // Cambia cuando se relee la fila con otra versión u otros hallazgos: el detalle no puede quedar por detrás de ella.
  const marcaFila = fila === null ? "" : `${fila.version}|${JSON.stringify(fila.hallazgos)}`;

  const [detalle, setDetalle] = useState<EstadoDetalle>({ id: compraId, datos: null, error: null, al: null });
  const [recarga, setRecarga] = useState(0);
  const recargar = useCallback(() => setRecarga((n) => n + 1), []);
  const [panel, setPanel] = useState(false);
  const [verHistorial, setVerHistorial] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // «Recordar para este proveedor» (spec 021, 016 P-8): el aviso se pide con el botón; clasificar desde el menú lo
  // ofrece por su cuenta (lo monta `AccionesFilaCompras`).
  const [recordando, setRecordando] = useState(false);

  // Cambia la compra, su fila (una acción la cambió) o se pide recargar: se vuelve a pedir el detalle. La
  // respuesta que llega tarde (de otra compra o de una carga vieja) se descarta.
  useEffect(() => {
    let vigente = true;
    const pedido = `${marcaFila}|${recarga}`;
    void obtenerDetalleLupa(clienteId, periodo, compraId).then((r) => {
      if (!vigente) return;
      setDetalle((previo) =>
        r.ok
          ? { id: compraId, datos: r.datos, error: null, al: pedido }
          : {
              id: compraId,
              datos: previo.id === compraId ? previo.datos : null,
              error: r.status === 401 ? null : r.mensaje,
              al: null,
            },
      );
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, periodo, compraId, marcaFila, recarga]);

  useEffect(() => {
    setPanel(false);
    setVerHistorial(false);
    setAviso(null);
    setRecordando(false);
  }, [compraId]);

  const actual: EstadoDetalle =
    detalle.id === compraId ? detalle : { id: compraId, datos: null, error: null, al: null };
  const datos = actual.datos;
  const comprobante = fila
    ? comprobanteDe(fila)
    : datos
      ? `${datos.cabecera.serie}-${datos.cabecera.numero}`
      : "";

  // 072 (H-A6-1): se acepta lo que el servidor tiene guardado. Sale del detalle y solo vale si está al día: subir u
  // obtener el XML cambia los hallazgos sin cambiar la versión.
  const vigentes: HallazgosVigentes = {
    hallazgos: datos?.hallazgos ?? [],
    espera:
      actual.al === `${marcaFila}|${recarga}`
        ? null
        : actual.error !== null
          ? L.hallazgos.sinActualizar
          : L.hallazgos.actualizando,
  };
  const puedeAceptar =
    fila !== null &&
    contexto.permisos.clasificar &&
    !fila.excluida &&
    vigentes.hallazgos.length > 0;
  const bloqueo = contexto.soloLectura;
  const bloqueoAceptar = bloqueo ?? vigentes.espera;
  const destinoVigente = fila !== null ? destinoRecordable(fila) : null;
  const reglasCliente = contexto.reglas;
  const ofrecerRecordar =
    fila !== null && contexto.permisos.gestionarReglas === true && reglasCliente !== undefined;
  const yaRecordado =
    fila !== null &&
    destinoVigente !== null &&
    reglasCliente !== undefined &&
    !ofreceRecordar(reglasCliente.lista, fila.proveedor, destinoVigente, true);

  function cerrar(): void {
    void (async () => {
      try {
        await revisarFila(compraId);
      } catch {
        // La grilla se refresca en la próxima carga.
      }
    })();
    alCerrar();
  }

  /** El foco se quedó en `body` o en un botón deshabilitado (el que se pulsó ya no actúa): vuelve a la raíz (RF-096). */
  function recuperarFoco(): void {
    const el = raiz.current;
    if (!el) return;
    const activo = document.activeElement;
    const perdido =
      activo === null ||
      activo === document.body ||
      (activo instanceof HTMLButtonElement && activo.disabled);
    // Un foco dentro de otra ventana (aceptar, excluir) o de un campo de la lupa no se toca.
    if (perdido) el.focus();
  }

  /** Misma regla que la grilla: sin solo lectura y fuera de las excluidas. */
  const puedeEditar = fila !== null && alEditar !== undefined && contexto.permisos.clasificar;
  const motivoSinEditar = bloqueo ?? (fila?.excluida ? M.errores.fila_excluida : null);

  function editar(): void {
    if (!puedeEditar || motivoSinEditar !== null) return;
    // Primero se recarga la fila (su versión es la base del `editar`) y luego se cede la edición a la grilla.
    void (async () => {
      try {
        await revisarFila(compraId);
      } catch {
        // La grilla se refresca en la próxima carga.
      }
      alEditar?.(compraId);
    })();
  }

  function abrirAceptacion(): void {
    if (puedeAceptar && bloqueoAceptar === null) setPanel(true);
  }

  /** El XML cambió (subido u obtenido): se releen el detalle y, para la grilla de detrás, la fila y el resumen. */
  function alCambiarXml(): void {
    recargar();
    void recargarTrasExito(contexto, compraId).catch(() => {
      // La grilla se refresca en la próxima carga; la lupa usa su propio detalle.
    });
  }

  const avisar: AlAvisar = (texto, tipo) => {
    setAviso(tipo === "error" ? null : texto);
    if (fila) alAvisarDe?.(fila)(texto, tipo);
  };

  const hayXml = datos?.xml.estado === "disponible";

  return (
    <ArmazonLupa
      idTitulo="titulo-lupa-compra"
      textos={{
        titulo: L.tituloModal(comprobante),
        cerrar: L.cerrar,
        anterior: L.anterior,
        siguiente: L.siguiente,
        posicion: L.posicion,
        ayudaTeclado: L.ayudaTeclado,
      }}
      actualId={compraId}
      orden={orden}
      alCambiar={alCambiar}
      alCerrar={cerrar}
      alEnter={abrirAceptacion}
      raizRef={raiz}
      fuera={
        panel && fila !== null ? (
          <Ventana>
            <AceptarSugerencias
              contexto={contexto}
              fila={fila}
              vigentes={vigentes}
              alAvisar={avisar}
              alTerminar={() => {
                setPanel(false);
                raiz.current?.focus();
              }}
              alCancelar={() => {
                setPanel(false);
                raiz.current?.focus();
              }}
            />
          </Ventana>
        ) : null
      }
    >
        {actual.error !== null && (
          <div className="flex flex-wrap items-center gap-3">
            <Alert tono="error" className="flex-1">
              <CircleAlert aria-hidden />
              {actual.error}
            </Alert>
            <Button variant="secundario" size="sm" onClick={recargar} className="max-lg:h-11">
              {L.reintentar}
            </Button>
          </div>
        )}
        {datos === null && actual.error === null && (
          <p role="status" className="text-sm text-tinta-suave">
            {L.cargando}
          </p>
        )}

        {datos !== null && (
          <>
            <CabeceraLupaCompra
              cabecera={datos.cabecera}
              segunHistorial={fila?.segunHistorial != null}
              estadoMontos={fila?.estadoMontos}
            />
            <EstadoXmlLupa
              contexto={contexto}
              compraId={compraId}
              xml={datos.xml}
              alRecargar={alCambiarXml}
              recuperarFoco={recuperarFoco}
              subir={
                subir?.(alCambiarXml) ?? (
                  <SubirXml
                    contexto={contexto}
                    compraId={compraId}
                    bloqueo={bloqueoDeXml(contexto)}
                    alSubido={alCambiarXml}
                  />
                )
              }
            />
            <ItemsXml
              items={datos.items}
              hayXml={hayXml}
              enDolares={datos.comparacion.some((f) => f.xmlOriginal !== undefined)}
            />
            <ComparacionXml
              filas={datos.comparacion}
              hayXml={hayXml}
              comparable={datos.comparable}
              tipoCambio={datos.cabecera.tipoCambio}
            />

            <section aria-label={L.secciones.hallazgos} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-tinta">{L.secciones.hallazgos}</h3>
              {datos.hallazgos.length === 0 ? (
                <p className="text-sm text-tinta-media">{L.hallazgos.sinHallazgos}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {datos.hallazgos.map((h) => (
                    <li key={h.regla} className="rounded-control border border-linea p-3 text-tinta-media">
                      <Badge tono="aviso" className="mr-2 h-auto min-h-6 whitespace-normal py-0.5">
                        {`${h.regla} · ${M.hallazgos[h.regla]}`}
                      </Badge>
                      {h.explicacion}
                      {h.regla === "R-GP" &&
                        h.sugerencia?.tipo === "excluir" &&
                        "puntaje" in h.sugerencia && (
                          <Senales puntaje={h.sugerencia.puntaje} senales={h.sugerencia.senales} />
                        )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label={L.secciones.historialProveedor} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-tinta">{L.secciones.historialProveedor}</h3>
              {datos.historialProveedor.length === 0 ? (
                <p className="text-sm text-tinta-media">{L.proveedor.sinHistorial}</p>
              ) : (
                <Table aria-label={L.proveedor.tabla}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead scope="col">{L.proveedor.periodo}</TableHead>
                      <TableHead scope="col">{L.proveedor.comprobante}</TableHead>
                      <TableHead scope="col">{L.proveedor.destino}</TableHead>
                      <TableHead scope="col">{L.proveedor.excluida}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datos.historialProveedor.map((p) => (
                      <TableRow key={`${p.periodo}|${p.serie}|${p.numero}`}>
                        <TableCell className="py-2">{p.periodo}</TableCell>
                        <TableCell className="py-2 font-mono text-[13px]">{`${p.serie}-${p.numero}`}</TableCell>
                        <TableCell className="py-2">{M.destinos[destinoDe(p)]}</TableCell>
                        <TableCell className="py-2">{p.excluida ? L.proveedor.si : L.proveedor.no}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          </>
        )}

        <section aria-label={L.secciones.acciones} className="flex flex-col gap-2 border-t border-linea pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {fila !== null && (
              <AccionesFilaCompras contexto={contexto} fila={fila} alAvisar={avisar} vigentes={vigentes} />
            )}
            {puedeEditar && (
              <Button
                variant="secundario"
                size="sm"
                onClick={editar}
                disabled={motivoSinEditar !== null}
                title={motivoSinEditar ?? L.editarAyuda}
                className="max-lg:h-11"
              >
                {L.editar}
              </Button>
            )}
            {puedeAceptar && (
              <Button
                variant="secundario"
                size="sm"
                onClick={abrirAceptacion}
                disabled={bloqueoAceptar !== null}
                title={bloqueoAceptar ?? undefined}
                className="max-lg:h-11"
              >
                {L.hallazgos.aceptar}
              </Button>
            )}
            {ofrecerRecordar && (
              <Button
                variant="secundario"
                size="sm"
                onClick={() => setRecordando(true)}
                disabled={destinoVigente === null || yaRecordado || bloqueo !== null}
                title={
                  bloqueo ?? (yaRecordado ? R.yaRecordado : undefined)
                }
                className="max-lg:h-11"
              >
                {R.recordarProveedor}
              </Button>
            )}
            <Button
              variant="secundario"
              size="sm"
              aria-expanded={verHistorial}
              onClick={() => setVerHistorial((v) => !v)}
              className="max-lg:h-11"
            >
              {verHistorial ? L.ocultarHistorial : L.historial}
            </Button>
          </div>
          {fila === null && <p className="text-sm text-tinta-media">{L.sinFila}</p>}
          {recordando && fila !== null && destinoVigente !== null && (
            <RecordarTrasClasificar
              key={`${compraId}|${destinoVigente}`}
              contexto={contexto}
              compraIds={[fila.id]}
              proveedor={fila.proveedor}
              destino={destinoVigente}
              alAvisar={avisar}
              alTerminar={() => setRecordando(false)}
            />
          )}
          {/* Con la pantalla de la grilla, ella anuncia el aviso (role="status"); aquí solo se muestra (018, P-2). */}
          <div aria-live={alAvisarDe ? undefined : "polite"}>{aviso && <p className="text-sm text-tinta-media">{aviso}</p>}</div>
          {verHistorial && (
            <div className="overflow-x-auto">
              <HistorialCompra
                key={`${compraId}|${version ?? 0}`}
                contexto={contexto}
                compraId={compraId}
                alCerrar={() => setVerHistorial(false)}
              />
            </div>
          )}
        </section>
    </ArmazonLupa>
  );
}
