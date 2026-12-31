"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  TAMANOS_PAGINA_VENTAS,
  filtrosVentasSchema,
  type DecisionMonedaMontos,
  type EstadoPeriodoRespuesta,
  type TamanoPaginaVentas,
} from "@contapp/shared";
import { PanelGenerar } from "../../../../../components/archivos/panel-generar";
import {
  Alert,
  Button,
  Card,
  CardTitle,
  EncabezadoPagina,
  Input,
  Label,
  Select,
  alertVariants,
  velo,
} from "../../../../../components/ui";
import { AgregarVenta } from "../../../../../components/ventas/agregar-venta";
import { ConfirmarAccion } from "../../../../../components/ventas/confirmar-accion";
import { ConfirmarMontosVenta } from "../../../../../components/ventas/confirmar-montos-venta";
import { CorregirVentaDialogo } from "../../../../../components/ventas/corregir-venta";
import { CruceSol } from "../../../../../components/ventas/cruce-sol";
import {
  CorrelatividadVentas,
  type RevertirElegido,
  type SaltoElegido,
} from "../../../../../components/ventas/correlatividad-ventas";
import { DescargaVentas } from "../../../../../components/ventas/descarga-ventas";
import { DiferenciasVentas } from "../../../../../components/ventas/diferencias-ventas";
import { EstadoPeriodoVentas } from "../../../../../components/ventas/estado-periodo-ventas";
import { EditarDatosSunatVenta } from "../../../../../components/ventas/editar-datos-sunat-venta";
import { ExcluirVenta } from "../../../../../components/ventas/excluir-venta";
import { ExportarVentas } from "../../../../../components/ventas/exportar-ventas";
import { GrillaVentas } from "../../../../../components/ventas/grilla-ventas";
import { HistorialVenta } from "../../../../../components/ventas/historial-venta";
import { JustificarSalto } from "../../../../../components/ventas/justificar-salto";
import { LupaVenta } from "../../../../../components/ventas/lupa-venta";
import { ResumenVentas } from "../../../../../components/ventas/resumen-ventas";
import { VersionVentaDialogo } from "../../../../../components/ventas/version-venta";
import {
  MENSAJES,
  cargarYo,
  mensajeDeError,
  tiene,
} from "../../../../../lib/acceso";
import { obtenerCliente, type ClienteDto } from "../../../../../lib/clientes";
import { MENSAJES_CORREGIR_VENTA as COR, type AccionMenuVenta } from "../../../../../lib/corregir-venta";
import { MENSAJES_DATOS_SUNAT } from "../../../../../lib/datos-sunat";
import { PERMISO_ENVIAR_SIRE } from "../../../../../lib/envios";
import {
  MENSAJES_COMPRAS,
  PERMISO_APROBAR_GENERAR,
  type EstadoPeriodoCompras,
} from "../../../../../lib/compras";
import {
  MENSAJES_VENTAS as M,
  PERIODO_VALIDO,
  SIN_FILTROS,
  bloqueoPorEstado,
  conMiles,
  listarDiferencias,
  listarPropuestas,
  listarVentas,
  obtenerCorrelatividad,
  obtenerResumenVentas,
  quitarVenta,
  restaurarVenta,
  revertirJustificacion,
  type CorrelatividadVentasDto,
  type DiferenciaVentasDto,
  type FiltrosGrilla,
  type PaginaVentasDto,
  type PropuestaVentasDto,
  type ResumenVentasConEstado,
  type VentaDto,
} from "../../../../../lib/ventas";

// Ventas del periodo de un cliente (spec 013, D14; RF-050, RF-052, RF-053, RF-056). El periodo (AAAAMM) se
// escribe aquí o llega en `?periodo=`. La pantalla solo pide y muestra: grilla paginada y virtualizada, resumen
// en soles, correlatividad y diferencias de la última descarga son cálculos del servidor, y los montos se
// muestran como cadenas. Ocultar acciones según permiso es comodidad (RNF-007); el backend valida.

const TAMANO_INICIAL: TamanoPaginaVentas = 25;

/** Formulario abierto sobre la correlatividad: justificar un salto o agregar una venta (con o sin salto). */
type Formulario =
  | { tipo: "justificar"; salto: SaltoElegido }
  | { tipo: "agregar"; salto: SaltoElegido | null };

/** Acción que espera confirmación (D23): revertir una justificación o quitar una venta agregada a mano. */
type Confirmacion =
  | { tipo: "revertir"; clave: string; justificacionId: string }
  | { tipo: "quitar"; clave: string; ventaId: string };

/** Excluir o restaurar una venta (012b, D12): ambos se piden desde la grilla o desde el panel y salen en un diálogo. */
type AccionExclusion =
  | { tipo: "excluir"; ventaId: string; clave: string | null }
  | { tipo: "restaurar"; ventaId: string; clave: string };

/** Diálogo elegido en el menú «Más» (059b); «Poner en 0.00» llega además desde el de excluir. */
type DialogoVenta =
  | { tipo: "corregir"; venta: VentaDto }
  | { tipo: "montos"; decision: DecisionMonedaMontos; venta: VentaDto }
  | { tipo: "cero" | "original"; ventaId: string; clave: string }
  | { tipo: "historial"; ventaId: string; clave: string; origen: VentaDto["origen"] };

/** Rechazos de una escritura tras los que lo que se ve puede no ser lo que hay en el servidor (059a). */
const RECARGA_TRAS_RECHAZO: ReadonlySet<number> = new Set([403, 404, 409]);

/** Cuánto dura el resalte de la venta ubicada desde el panel. */
const DURACION_RESALTE_MS = 6000;

/** Cuenta una petición por tipo de dato para descartar respuestas que llegan tarde (cambio de periodo o filtros). */
function useSecuencia() {
  const n = useRef(0);
  return {
    nueva: () => ++n.current,
    vigente: (id: number) => id === n.current,
    invalidar: () => {
      n.current += 1;
    },
  };
}

function Ventas() {
  const { clienteId } = useParams<{ clienteId: string }>();
  const busqueda = useSearchParams();
  const [permisos, setPermisos] = useState<{
    ver: boolean;
    descargar: boolean;
    clasificar: boolean;
    aprobarGenerar: boolean;
    /** `sire.enviar` (spec 032). */
    enviar: boolean;
  } | null>(null);
  const [cliente, setCliente] = useState<ClienteDto | null>(null);
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null);

  const [periodo, setPeriodo] = useState(busqueda.get("periodo") ?? "");
  const periodoValido = PERIODO_VALIDO.test(periodo);

  const [pagina, setPagina] = useState(1);
  const [tamano, setTamano] = useState<TamanoPaginaVentas>(TAMANO_INICIAL);
  const [borrador, setBorrador] = useState<FiltrosGrilla>(SIN_FILTROS);
  const [filtros, setFiltros] = useState<FiltrosGrilla>(SIN_FILTROS);
  const [filtrosInvalidos, setFiltrosInvalidos] = useState(false);

  const [datosPagina, setDatosPagina] = useState<PaginaVentasDto | null>(null);
  const [resumen, setResumen] = useState<ResumenVentasConEstado | null>(null);
  const [estado, setEstado] = useState<EstadoPeriodoCompras>("abierto");
  const [marca, setMarca] = useState<{
    estado: EstadoPeriodoCompras;
    en: string;
    autor: EstadoPeriodoRespuesta["autor"];
  } | null>(null);
  const [exclusion, setExclusion] = useState<AccionExclusion | null>(null);
  const [dialogoVenta, setDialogoVenta] = useState<DialogoVenta | null>(null);
  /** «Editar datos para SUNAT» (spec 043, T8b): la venta cuyos datos se editan. */
  const [edicionDatos, setEdicionDatos] = useState<VentaDto | null>(null);
  /** Sube cuando las ventas cambian: la tarjeta «Cruce con SOL» relee. */
  const [recargaSol, setRecargaSol] = useState(0);
  const [resaltada, setResaltada] = useState<string | null>(null);
  // Lupa del comprobante (spec 034): `orden` es el de la grilla al abrirla, para que ← → lo sigan.
  const [lupa, setLupa] = useState<{ id: string; orden: string[] } | null>(null);
  const [porUbicar, setPorUbicar] = useState<string | null>(null);
  const temporizadorResalte = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [correlatividad, setCorrelatividad] =
    useState<CorrelatividadVentasDto | null>(null);
  const [propuestas, setPropuestas] = useState<PropuestaVentasDto[] | null>(
    null,
  );
  const [diferencias, setDiferencias] = useState<DiferenciaVentasDto[] | null>(
    null,
  );
  const [formulario, setFormulario] = useState<Formulario | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<Confirmacion | null>(null);
  const [ejecutando, setEjecutando] = useState(false);

  const sGrilla = useSecuencia();
  const sResumen = useSecuencia();
  const sCorrelatividad = useSecuencia();
  const sPropuestas = useSecuencia();

  const verVentas = permisos?.ver === true;

  // Cambia el cliente o el periodo: la lupa abierta ya no es de esta pantalla.
  useEffect(() => {
    setLupa(null);
  }, [clienteId, periodo]);
  const archivado = cliente?.archivado === true;

  // Permisos y cliente (una sola vez: `GET /acceso/yo` y `GET /clientes/:id`).
  useEffect(() => {
    let vigente = true;
    (async () => {
      const { yo, status } = await cargarYo();
      if (!vigente) return;
      if (!yo) {
        if (status !== 401) setErrorGeneral(mensajeDeError(status, null));
        setPermisos({
          ver: false,
          descargar: false,
          clasificar: false,
          aprobarGenerar: false,
          enviar: false,
        });
        return;
      }
      const ver = tiene(yo, "clientes.ver");
      setPermisos({
        ver,
        descargar: tiene(yo, "sire.descargar"),
        clasificar: tiene(yo, "sire.clasificar"),
        aprobarGenerar: tiene(yo, PERMISO_APROBAR_GENERAR),
        enviar: tiene(yo, PERMISO_ENVIAR_SIRE),
      });
      if (!ver) {
        setErrorGeneral(MENSAJES.sinPermiso);
        return;
      }
      const c = await obtenerCliente(clienteId);
      if (vigente && c.ok && c.datos) setCliente(c.datos);
    })().catch(() => {
      if (vigente) {
        setPermisos({
          ver: false,
          descargar: false,
          clasificar: false,
          aprobarGenerar: false,
          enviar: false,
        });
        setErrorGeneral(MENSAJES.errorGeneral);
      }
    });
    return () => {
      vigente = false;
    };
  }, [clienteId]);

  // `limpiarError`: en la recarga conjunta, el acierto de la grilla no debe borrar el fallo de otra lectura.
  const cargarGrilla = useCallback(async (limpiarError = true) => {
    const id = sGrilla.nueva();
    try {
      const r = await listarVentas(clienteId, periodo, pagina, tamano, filtros);
      if (!sGrilla.vigente(id)) return;
      if (r.ok && r.datos) {
        setDatosPagina(r.datos);
        if (limpiarError) setErrorGeneral(null);
      } else if (r.status !== 401) {
        setErrorGeneral(mensajeDeError(r.status, r.datos));
      }
    } catch {
      if (sGrilla.vigente(id)) setErrorGeneral(MENSAJES.errorGeneral);
    }
    // `sGrilla` es estable (solo envuelve un ref).
  }, [clienteId, periodo, pagina, tamano, filtros]);

  const falla = useCallback((status: number, datos: unknown) => {
    if (status !== 401) setErrorGeneral(mensajeDeError(status, datos));
  }, []);

  const cargarResumen = useCallback(async () => {
    const id = sResumen.nueva();
    const r = await obtenerResumenVentas(clienteId, periodo);
    if (!sResumen.vigente(id)) return;
    if (r.ok && r.datos) {
      setResumen(r.datos);
      // Un servidor anterior a 012b no manda el estado: el periodo cuenta como abierto.
      setEstado(r.datos.estado ?? "abierto");
      // P-1: quién marcó y cuándo viene del resumen, así que sobrevive a recargar y a verlo otra persona.
      setMarca(
        r.datos.estado && r.datos.en
          ? {
              estado: r.datos.estado,
              en: r.datos.en,
              autor: r.datos.autor ?? null,
            }
          : null,
      );
    } else falla(r.status, r.datos);
    // `sResumen` es estable (solo envuelve un ref).
  }, [clienteId, periodo, falla]);

  const cargarCorrelatividad = useCallback(async () => {
    const id = sCorrelatividad.nueva();
    const r = await obtenerCorrelatividad(clienteId, periodo);
    if (!sCorrelatividad.vigente(id)) return;
    if (r.ok && r.datos) setCorrelatividad(r.datos);
    else falla(r.status, r.datos);
  }, [clienteId, periodo, falla]);

  const cargarPropuestas = useCallback(async () => {
    const id = sPropuestas.nueva();
    const r = await listarPropuestas(clienteId, periodo);
    if (!sPropuestas.vigente(id)) return;
    if (!(r.ok && Array.isArray(r.datos))) {
      falla(r.status, r.datos);
      return;
    }
    setPropuestas(r.datos);
    const ultima = r.datos[0];
    if (!ultima) {
      setDiferencias(null);
      return;
    }
    const d = await listarDiferencias(clienteId, periodo, ultima.id);
    if (!sPropuestas.vigente(id)) return;
    if (d.ok && Array.isArray(d.datos)) setDiferencias(d.datos);
    else falla(d.status, d.datos);
  }, [clienteId, periodo, falla]);

  const cargarResto = useCallback(async () => {
    try {
      await Promise.all([
        cargarResumen(),
        cargarCorrelatividad(),
        cargarPropuestas(),
      ]);
    } catch {
      setErrorGeneral(MENSAJES.errorGeneral);
    }
  }, [cargarResumen, cargarCorrelatividad, cargarPropuestas]);

  // Cambia el periodo o el cliente: lo anterior deja de valer y se vuelve a pedir todo.
  useEffect(() => {
    if (!verVentas || !periodoValido) return;
    void cargarResto();
    return () => {
      sResumen.invalidar();
      sCorrelatividad.invalidar();
      sPropuestas.invalidar();
    };
  }, [verVentas, periodoValido, cargarResto]);

  // Cambia la página, el tamaño o los filtros: solo la grilla.
  useEffect(() => {
    if (!verVentas || !periodoValido) return;
    void cargarGrilla();
    return () => sGrilla.invalidar();
  }, [verVentas, periodoValido, cargarGrilla]);

  function cambiarPeriodo(valor: string) {
    const nuevo = valor.trim();
    setPeriodo(nuevo);
    setPagina(1);
    setDatosPagina(null);
    setResumen(null);
    setEstado("abierto");
    setMarca(null);
    setExclusion(null);
    setDialogoVenta(null);
    setResaltada(null);
    setPorUbicar(null);
    setCorrelatividad(null);
    setPropuestas(null);
    setDiferencias(null);
    setFormulario(null);
    setAviso(null);
    setErrorAccion(null);
    setConfirmacion(null);
  }

  function abrirFormulario(f: Formulario) {
    setAviso(null);
    setErrorAccion(null);
    setConfirmacion(null);
    setFormulario(f);
  }

  function pedirConfirmacion(c: Confirmacion) {
    setAviso(null);
    setErrorAccion(null);
    setFormulario(null);
    setConfirmacion(c);
  }

  /** Confirmada la acción: llama a la API y recarga lo que cambia; un error del servidor sale en un aviso. */
  async function ejecutarConfirmacion() {
    const c = confirmacion;
    if (c === null || ejecutando) return;
    setEjecutando(true);
    try {
      const r =
        c.tipo === "revertir"
          ? await revertirJustificacion(clienteId, periodo, c.justificacionId)
          : await quitarVenta(clienteId, periodo, c.ventaId);
      setConfirmacion(null);
      if (r.ok) {
        setAviso(c.tipo === "revertir" ? M.justificacionRevertida : M.ventaQuitada);
        if (c.tipo === "quitar") {
          recargarTrasCambio();
        } else {
          void cargarCorrelatividad().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
        }
      } else if (r.status !== 401) {
        setErrorAccion(c.tipo === "revertir" ? M.errorRevertir : M.errorQuitar);
        // Lo que ve la persona debe ser lo que dice el servidor (p. ej. otra persona ya la revirtió).
        if (c.tipo === "revertir")
          void cargarCorrelatividad().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
        else if (RECARGA_TRAS_RECHAZO.has(r.status)) recargarTrasCambio();
      }
    } catch {
      setConfirmacion(null);
      setErrorAccion(c.tipo === "revertir" ? M.errorRevertir : M.errorQuitar);
    } finally {
      setEjecutando(false);
    }
  }

  /** Justificada: se cierra el formulario y solo cambia la alerta de correlatividad. */
  function alJustificar() {
    setFormulario(null);
    void cargarCorrelatividad().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
  }

  /**
   * La única recarga tras excluir, restaurar, quitar o agregar (también si el servidor lo rechaza): grilla, resumen
   * (estado y excluidas; el previo del panel lo sigue), saltos y tarjeta de SOL.
   */
  function recargarTrasCambio({ sol = true }: { sol?: boolean } = {}) {
    setErrorGeneral(null);
    void Promise.all([cargarGrilla(false), cargarResumen(), cargarCorrelatividad()]).catch(() =>
      setErrorGeneral(MENSAJES.errorGeneral),
    );
    if (sol) setRecargaSol((n) => n + 1);
  }

  /** Agregada: la propuesta original no se toca. La tarjeta de SOL ya relee sola tras su propio «Agregar». */
  function alAgregarVenta(desde: "pantalla" | "sol") {
    setFormulario(null);
    setAviso(M.ventaAgregada);
    recargarTrasCambio({ sol: desde !== "sol" });
  }

  function alRechazarAlta(status: number) {
    if (RECARGA_TRAS_RECHAZO.has(status)) recargarTrasCambio();
  }

  /** El estado del periodo lo cambió esta persona (revisar o reabrir): se guarda y se recarga el resumen. */
  function alCambiarEstado(r: EstadoPeriodoRespuesta) {
    setEstado(r.estado);
    setMarca(
      r.en === null ? null : { estado: r.estado, en: r.en, autor: r.autor },
    );
    void cargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
  }

  function resaltar(id: string) {
    if (temporizadorResalte.current !== null) clearTimeout(temporizadorResalte.current);
    setResaltada(id);
    temporizadorResalte.current = setTimeout(() => setResaltada(null), DURACION_RESALTE_MS);
  }
  useEffect(
    () => () => {
      if (temporizadorResalte.current !== null) clearTimeout(temporizadorResalte.current);
    },
    [],
  );

  /** Ubica y resalta una venta (enlace de un error del panel): si no está en la página, se piden todas sin filtros. */
  function ubicarFila(id: string) {
    setAviso(null);
    setErrorAccion(null);
    if (datosPagina?.filas.some((f) => f.id === id)) {
      resaltar(id);
      return;
    }
    const sinFiltros = JSON.stringify(filtros) === JSON.stringify(SIN_FILTROS);
    if (tamano === "todas" && pagina === 1 && sinFiltros) {
      setErrorAccion(M.noSeUbico);
      return;
    }
    setBorrador(SIN_FILTROS);
    setFiltros(SIN_FILTROS);
    setFiltrosInvalidos(false);
    setTamano("todas");
    setPagina(1);
    setDatosPagina(null);
    setPorUbicar(id);
  }

  useEffect(() => {
    if (porUbicar === null || datosPagina === null) return;
    if (datosPagina.filas.some((f) => f.id === porUbicar)) resaltar(porUbicar);
    else setErrorAccion(M.noSeUbico);
    setPorUbicar(null);
    // `resaltar` solo usa un ref y setters.
  }, [porUbicar, datosPagina]);

  function pedirExclusion(a: AccionExclusion) {
    setAviso(null);
    setErrorAccion(null);
    setFormulario(null);
    setConfirmacion(null);
    setExclusion(a);
  }

  function pedirAccionVenta(accion: AccionMenuVenta, v: VentaDto) {
    setAviso(null);
    setErrorAccion(null);
    setFormulario(null);
    setConfirmacion(null);
    setExclusion(null);
    const clave = `${v.serie}-${v.numero}`;
    if (accion === "corregir") setDialogoVenta({ tipo: accion, venta: v });
    else if (accion === "convertir" || accion === "ya_en_soles")
      setDialogoVenta({ tipo: "montos", decision: accion, venta: v });
    else if (accion === "historial") setDialogoVenta({ tipo: accion, ventaId: v.id, clave, origen: v.origen });
    else setDialogoVenta({ tipo: accion, ventaId: v.id, clave });
  }

  /** Cambiados los montos de una venta: se cierra el diálogo, se avisa y se recarga todo lo que depende de ellos. */
  function alCambiarMontos(mensaje: string) {
    setDialogoVenta(null);
    setAviso(mensaje);
    recargarTrasCambio();
  }

  function alRechazarVersion(status: number) {
    if (RECARGA_TRAS_RECHAZO.has(status)) recargarTrasCambio();
  }

  function pedirEdicionDatos(v: VentaDto) {
    setAviso(null);
    setErrorAccion(null);
    setFormulario(null);
    setConfirmacion(null);
    setExclusion(null);
    setEdicionDatos(v);
  }

  /** Guardados los datos para SUNAT: la fila se refresca con la `VentaDto` de la respuesta y el previo del archivo se vuelve a pedir. */
  function alEditarDatosGuardados(v: VentaDto) {
    setEdicionDatos(null);
    setAviso(MENSAJES_DATOS_SUNAT.guardados);
    setDatosPagina((p) => (p === null ? p : { ...p, filas: p.filas.map((f) => (f.id === v.id ? v : f)) }));
    // La correlatividad también: puede cambiar lo que modifica una nota (059a, R-13).
    void Promise.all([cargarResumen(), cargarCorrelatividad()]).catch(() =>
      setErrorGeneral(MENSAJES.errorGeneral),
    );
  }

  /** Para el diálogo de excluir del panel: la clave sale de la grilla si la venta está en la página cargada. */
  const claveDe = (id: string): string | null => {
    const v = datosPagina?.filas.find((f) => f.id === id);
    return v ? `${v.serie}-${v.numero}` : null;
  };

  async function ejecutarRestaurar() {
    const a = exclusion;
    if (a?.tipo !== "restaurar" || ejecutando) return;
    setEjecutando(true);
    try {
      const r = await restaurarVenta(clienteId, periodo, a.ventaId);
      setExclusion(null);
      if (r.ok) {
        setAviso(M.ventaRestaurada);
        recargarTrasCambio();
      } else if (r.status !== 401) {
        setErrorAccion(r.mensaje || M.errorRestaurar);
        // Otra persona cambió el estado o la venta: se vuelve a pedir lo que ve la pantalla.
        recargarTrasCambio();
      }
    } catch {
      setExclusion(null);
      setErrorAccion(M.errorRestaurar);
    } finally {
      setEjecutando(false);
    }
  }

  function aplicarFiltros(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const limpios: FiltrosGrilla = {
      q: borrador.q,
      tipo: borrador.tipo.trim(),
      serie: borrador.serie.trim(),
      min: borrador.min.trim(),
      max: borrador.max.trim(),
    };
    const consulta = Object.fromEntries(
      Object.entries(limpios).filter(([, v]) => v !== ""),
    );
    if (!filtrosVentasSchema.safeParse(consulta).success) {
      setFiltrosInvalidos(true);
      return;
    }
    setFiltrosInvalidos(false);
    setFiltros(limpios);
    setPagina(1);
  }

  function recargarTodo() {
    void cargarGrilla();
    void cargarResto();
  }

  if (permisos === null) return <main className="p-6 text-tinta-suave">Cargando…</main>;

  if (!permisos.ver) {
    return (
      <main className="flex flex-col gap-4 p-6">
        {errorGeneral && <Alert tono="error">{errorGeneral}</Alert>}
      </main>
    );
  }

  const puedeDescargar = permisos.descargar && !archivado;
  const puedeClasificar = permisos.clasificar && !archivado;
  // P-1, P-9: con `generado` nadie escribe; con `revisado`, solo quien tiene `sire.aprobar_generar`. Los botones
  // siguen a la vista pero deshabilitados, con este texto.
  const bloqueo = bloqueoPorEstado(estado, permisos.aprobarGenerar);
  const escribible = bloqueo === null;
  /** Toda venta del SIRE se puede excluir (059a, R-1); la agregada a mano se quita. */
  const puedeExcluirFila = (v: VentaDto): boolean => v.origen === "sire";
  const total = datosPagina?.total ?? 0;
  const hayMas =
    datosPagina !== null &&
    tamano !== "todas" &&
    pagina * tamano < datosPagina.total;
  const hrefCompras = `/clientes/${encodeURIComponent(clienteId)}/compras${
    periodoValido ? `?periodo=${periodo}` : ""
  }`;
  const hrefImportar = `/clientes/${encodeURIComponent(clienteId)}/ventas/importar${
    periodoValido ? `?periodo=${periodo}` : ""
  }`;

  return (
    // En celular (P-3) «Generar archivo» queda fijo abajo: el `pb-28` deja ver el final de la página.
    <main className="flex flex-col gap-6 p-4 pb-28 md:p-6 md:pb-6">
      <EncabezadoPagina
        titulo={M.titulo}
        descripcion={
          cliente ? (
            <>
              {cliente.razonSocial} · RUC <span className="font-mono">{cliente.ruc}</span>
            </>
          ) : undefined
        }
        acciones={
          /* Enlace entre Ventas y Compras (spec 015, D-1). */
          <nav aria-label="Registros del cliente" className="flex flex-wrap gap-2">
            <Button asChild variant="secundario" className="max-lg:h-11">
              <Link href={hrefCompras}>{MENSAJES_COMPRAS.enlaceCompras}</Link>
            </Button>
          </nav>
        }
      />

      {archivado && (
        <Alert tono="aviso" role="status" className="w-full max-w-xl">
          {M.clienteArchivado}
        </Alert>
      )}
      {errorGeneral && <Alert tono="error">{errorGeneral}</Alert>}

      <div className="flex flex-wrap items-end gap-3">
        <Label className="w-40">
          {M.etiquetaPeriodo}
          <Input
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoComplete="off"
            value={periodo}
            onChange={(e) => cambiarPeriodo(e.target.value)}
            aria-describedby={
              periodo !== "" && !periodoValido ? "periodo-ayuda" : undefined
            }
            className="font-mono font-normal max-lg:h-11"
          />
        </Label>
        {puedeDescargar &&
          (escribible ? (
            <Button asChild variant="secundario" className="max-lg:h-11">
              <Link href={hrefImportar}>{M.importar}</Link>
            </Button>
          ) : (
            <span
              aria-disabled="true"
              title={bloqueo ?? undefined}
              className="inline-flex h-10 cursor-not-allowed items-center rounded-control border border-linea-control bg-hoja px-4 text-sm font-semibold text-tinta opacity-45 max-lg:h-11"
            >
              {M.importar}
            </span>
          ))}
        <ExportarVentas
          key={`exportar|${clienteId}|${periodo}`}
          clienteId={clienteId}
          periodo={periodo}
          periodoValido={periodoValido}
        />
        {puedeClasificar && (
          <Button
            type="button"
            variant="secundario"
            disabled={!periodoValido || !escribible}
            title={bloqueo ?? undefined}
            onClick={() => abrirFormulario({ tipo: "agregar", salto: null })}
            className="max-lg:h-11"
          >
            {M.agregarVentaManual}
          </Button>
        )}
      </div>
      {periodo !== "" && !periodoValido && (
        <p id="periodo-ayuda" className="m-0 text-sm text-error">
          {M.periodoInvalido}
        </p>
      )}

      {periodoValido && (
        <EstadoPeriodoVentas
          key={`estado|${clienteId}|${periodo}`}
          clienteId={clienteId}
          periodo={periodo}
          estado={estado}
          clasificar={permisos.clasificar}
          aprobarGenerar={permisos.aprobarGenerar}
          archivado={archivado}
          en={marca !== null && marca.estado === estado ? marca.en : null}
          autor={marca !== null && marca.estado === estado ? marca.autor : null}
          alCambiar={alCambiarEstado}
          alRecargar={() =>
            void cargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral))
          }
        />
      )}
      {periodoValido && bloqueo !== null && (
        // Se conserva el `<p role="status">`: las pruebas lo buscan por `p` (regla 1); mismo aspecto que `Alert` aviso.
        <p role="status" className={`${alertVariants({ tono: "aviso" })} m-0 w-full max-w-xl`}>
          {bloqueo}
        </p>
      )}

      {periodoValido && (
        <PanelGenerar
          key={`archivo|${clienteId}|${periodo}`}
          clienteId={clienteId}
          periodo={periodo}
          libro="ventas"
          puedeVer={permisos.ver}
          puedeGenerar={permisos.aprobarGenerar && !archivado}
          puedeEnviar={permisos.enviar && !archivado}
          alEnvioCambiado={() =>
            void Promise.all([cargarGrilla(), cargarResumen()]).catch(() =>
              setErrorGeneral(MENSAJES.errorGeneral),
            )
          }
          recarga={resumen}
          bloqueo={bloqueo}
          alUbicarFila={ubicarFila}
          alGenerado={() =>
            void Promise.all([cargarGrilla(), cargarResumen()]).catch(() =>
              setErrorGeneral(MENSAJES.errorGeneral),
            )
          }
          alExcluir={
            puedeClasificar
              ? (id, comprobante) =>
                  pedirExclusion({ tipo: "excluir", ventaId: id, clave: claveDe(id) ?? comprobante })
              : undefined
          }
          alRestaurar={
            puedeClasificar
              ? (x) =>
                  pedirExclusion({
                    tipo: "restaurar",
                    ventaId: x.filaId,
                    clave: x.comprobante,
                  })
              : undefined
          }
        />
      )}

      <DescargaVentas
        key={`${clienteId}|${periodo}`}
        clienteId={clienteId}
        periodo={periodo}
        puedeDescargar={puedeDescargar}
        bloqueo={bloqueo}
        periodoValido={periodoValido}
        ultimaPropuesta={propuestas?.[0]}
        cargadas={propuestas !== null}
        alCompletar={recargarTodo}
      />

      {periodoValido && (
        <>
          <ResumenVentas resumen={resumen} />

          <CruceSol
            key={`${clienteId}|${periodo}`}
            clienteId={clienteId}
            periodo={periodo}
            puedeCruzar={puedeDescargar}
            puedeAgregar={puedeClasificar}
            alAgregar={() => alAgregarVenta("sol")}
            alRechazarAlta={alRechazarAlta}
            recarga={recargaSol}
          />

          <CorrelatividadVentas
            correlatividad={correlatividad}
            puedeClasificar={puedeClasificar}
            alJustificar={
              escribible
                ? (salto) => abrirFormulario({ tipo: "justificar", salto })
                : undefined
            }
            alAgregar={
              escribible
                ? (salto) => abrirFormulario({ tipo: "agregar", salto })
                : undefined
            }
            alRevertir={
              escribible
                ? (r: RevertirElegido) => pedirConfirmacion({ tipo: "revertir", ...r })
                : undefined
            }
          />

          {aviso && <Alert tono="ok">{aviso}</Alert>}
          {errorAccion && <Alert tono="error">{errorAccion}</Alert>}
          {puedeClasificar && escribible && confirmacion && (
            <ConfirmarAccion
              mensaje={
                confirmacion.tipo === "revertir"
                  ? M.confirmarRevertir(confirmacion.clave)
                  : M.confirmarQuitar(confirmacion.clave)
              }
              ocupado={ejecutando}
              alConfirmar={() => void ejecutarConfirmacion()}
              alCancelar={() => setConfirmacion(null)}
            />
          )}
          {puedeClasificar && escribible && formulario?.tipo === "justificar" && (
            <JustificarSalto
              key={`j|${periodo}|${formulario.salto.tipo}|${formulario.salto.serie}|${formulario.salto.desde}|${formulario.salto.hasta}`}
              clienteId={clienteId}
              periodo={periodo}
              salto={formulario.salto}
              alGuardar={alJustificar}
              alCancelar={() => setFormulario(null)}
            />
          )}
          {puedeClasificar && escribible && formulario?.tipo === "agregar" && (
            <AgregarVenta
              key={`a|${periodo}|${formulario.salto?.tipo}|${formulario.salto?.serie}|${formulario.salto?.desde}`}
              clienteId={clienteId}
              periodo={periodo}
              salto={formulario.salto}
              alAgregar={() => alAgregarVenta("pantalla")}
              alFallar={alRechazarAlta}
              alCancelar={() => setFormulario(null)}
            />
          )}

          <Card aria-label={M.tablaVentas}>
            <CardTitle>{M.tablaVentas}</CardTitle>

            <form
              onSubmit={aplicarFiltros}
              noValidate
              className="flex flex-wrap items-end gap-3"
            >
              <Label>
                {M.buscar}
                <Input
                  type="text"
                  value={borrador.q}
                  onChange={(e) => setBorrador({ ...borrador, q: e.target.value })}
                  className="font-normal max-lg:h-11"
                />
              </Label>
              <Label>
                {M.filtroTipo}
                <Input
                  type="text"
                  value={borrador.tipo}
                  onChange={(e) =>
                    setBorrador({ ...borrador, tipo: e.target.value })
                  }
                  className="w-20 font-normal max-lg:h-11"
                />
              </Label>
              <Label>
                {M.filtroSerie}
                <Input
                  type="text"
                  value={borrador.serie}
                  onChange={(e) =>
                    setBorrador({ ...borrador, serie: e.target.value })
                  }
                  className="w-24 font-mono font-normal max-lg:h-11"
                />
              </Label>
              <Label>
                {M.montoMinimo}
                <Input
                  type="text"
                  inputMode="decimal"
                  value={borrador.min}
                  onChange={(e) =>
                    setBorrador({ ...borrador, min: e.target.value })
                  }
                  className="w-32 cifra font-normal max-lg:h-11"
                />
              </Label>
              <Label>
                {M.montoMaximo}
                <Input
                  type="text"
                  inputMode="decimal"
                  value={borrador.max}
                  onChange={(e) =>
                    setBorrador({ ...borrador, max: e.target.value })
                  }
                  className="w-32 cifra font-normal max-lg:h-11"
                />
              </Label>
              <Button type="submit" variant="secundario" className="max-lg:h-11">
                {M.filtrar}
              </Button>
            </form>
            {filtrosInvalidos && (
              <p className="m-0 text-sm text-error">{M.filtrosInvalidos}</p>
            )}

            {datosPagina?.avisos.includes("todas_limitada") && (
              <Alert tono="aviso" role="status">
                {M.todasLimitada(conMiles(datosPagina.total))}
              </Alert>
            )}

            <GrillaVentas
              key={`${pagina}|${tamano}|${JSON.stringify(filtros)}`}
              filas={datosPagina?.filas ?? []}
              columnasEnUso={resumen?.columnasEnUso}
              resaltada={resaltada}
              bloqueo={bloqueo}
              puedeExcluir={puedeExcluirFila}
              alAbrirLupa={(v: VentaDto) =>
                setLupa({ id: v.id, orden: (datosPagina?.filas ?? []).map((f) => f.id) })
              }
              alExcluir={
                puedeClasificar
                  ? (v: VentaDto) =>
                      pedirExclusion({
                        tipo: "excluir",
                        ventaId: v.id,
                        clave: `${v.serie}-${v.numero}`,
                      })
                  : undefined
              }
              alRestaurar={
                puedeClasificar
                  ? (v: VentaDto) =>
                      pedirExclusion({
                        tipo: "restaurar",
                        ventaId: v.id,
                        clave: `${v.serie}-${v.numero}`,
                      })
                  : undefined
              }
              alEditarDatos={puedeClasificar ? pedirEdicionDatos : undefined}
              alAccion={pedirAccionVenta}
              escribe={puedeClasificar}
              alQuitar={
                puedeClasificar
                  ? (v: VentaDto) =>
                      pedirConfirmacion({
                        tipo: "quitar",
                        clave: `${v.serie}-${v.numero}`,
                        ventaId: v.id,
                      })
                  : undefined
              }
            />

            <div className="flex flex-wrap items-center gap-3 text-sm text-tinta-media">
              <Label className="flex-row items-center gap-2 font-normal">
                {M.filasPorPagina}
                <Select
                  value={String(tamano)}
                  onChange={(e) => {
                    const v = e.target.value;
                    setTamano(v === "todas" ? "todas" : (Number(v) as TamanoPaginaVentas));
                    setPagina(1);
                  }}
                  className="w-24 max-lg:h-11"
                >
                  {TAMANOS_PAGINA_VENTAS.map((t) => (
                    <option key={t} value={String(t)}>
                      {String(t)}
                    </option>
                  ))}
                </Select>
              </Label>
              <Button
                type="button"
                variant="secundario"
                disabled={pagina <= 1}
                onClick={() => setPagina(pagina - 1)}
                className="max-lg:h-11"
              >
                {M.anterior}
              </Button>
              <span>
                Página {pagina} · {conMiles(total)} comprobantes
              </span>
              <Button
                type="button"
                variant="secundario"
                disabled={!hayMas}
                onClick={() => setPagina(pagina + 1)}
                className="max-lg:h-11"
              >
                {M.siguiente}
              </Button>
            </div>
          </Card>

          {propuestas !== null && propuestas.length > 0 && (
            <DiferenciasVentas diferencias={diferencias} />
          )}
        </>
      )}

      {lupa !== null && periodoValido && (
        <LupaVenta
          clienteId={clienteId}
          periodo={periodo}
          filas={datosPagina?.filas ?? []}
          orden={lupa.orden}
          ventaId={lupa.id}
          puedeSubir={puedeClasificar}
          alCambiar={(id) => setLupa({ id, orden: lupa.orden })}
          alCerrar={() => setLupa(null)}
        />
      )}

      {/* Excluir y restaurar salen en un diálogo sobre todo lo demás: el panel lateral no lo tapa. */}
      {puedeClasificar && escribible && exclusion !== null && (
        <div className={`${velo} flex items-center justify-center p-4`}>
          {exclusion.tipo === "excluir" ? (
            <ExcluirVenta
              key={`x|${exclusion.ventaId}`}
              clienteId={clienteId}
              periodo={periodo}
              ventaId={exclusion.ventaId}
              clave={exclusion.clave}
              notas={correlatividad?.notas?.find((n) => n.ventaId === exclusion.ventaId)}
              alTerminar={() => {
                setExclusion(null);
                setAviso(M.ventaExcluida);
                recargarTrasCambio();
              }}
              alCancelar={() => setExclusion(null)}
              alFallar={(status) => {
                if (RECARGA_TRAS_RECHAZO.has(status)) recargarTrasCambio();
              }}
              alPonerEnCero={() => {
                setExclusion(null);
                setDialogoVenta({ tipo: "cero", ventaId: exclusion.ventaId, clave: exclusion.clave ?? "" });
              }}
            />
          ) : (
            <ConfirmarAccion
              key={`r|${exclusion.ventaId}`}
              mensaje={M.confirmarRestaurar(exclusion.clave)}
              ocupado={ejecutando}
              alConfirmar={() => void ejecutarRestaurar()}
              alCancelar={() => setExclusion(null)}
            />
          )}
        </div>
      )}

      {/* Menú «Más» (059b). No dependen de `escribible`: si el periodo se bloquea con uno abierto, lo explica él. */}
      {periodoValido && dialogoVenta?.tipo === "montos" && puedeClasificar && (
        <ConfirmarMontosVenta
          key={`m|${dialogoVenta.venta.id}|${dialogoVenta.decision}`}
          clienteId={clienteId}
          periodo={periodo}
          venta={dialogoVenta.venta}
          decision={dialogoVenta.decision}
          bloqueo={bloqueo}
          alTerminar={() =>
            alCambiarMontos(
              dialogoVenta.decision === "convertir" ? M.montosSoles.convertida : M.montosSoles.confirmada,
            )
          }
          alCancelar={() => setDialogoVenta(null)}
          alRechazo={alRechazarVersion}
        />
      )}
      {periodoValido && dialogoVenta?.tipo === "corregir" && puedeClasificar && (
        <CorregirVentaDialogo
          key={dialogoVenta.venta.id}
          clienteId={clienteId}
          periodo={periodo}
          venta={datosPagina?.filas.find((f) => f.id === dialogoVenta.venta.id) ?? dialogoVenta.venta}
          bloqueo={bloqueo}
          alTerminar={() => alCambiarMontos(COR.corregida)}
          alCancelar={() => setDialogoVenta(null)}
          alRechazo={alRechazarVersion}
        />
      )}
      {periodoValido && (dialogoVenta?.tipo === "cero" || dialogoVenta?.tipo === "original") && puedeClasificar && (
        <VersionVentaDialogo
          key={`${dialogoVenta.tipo}|${dialogoVenta.ventaId}`}
          clienteId={clienteId}
          periodo={periodo}
          ventaId={dialogoVenta.ventaId}
          clave={dialogoVenta.clave}
          accion={dialogoVenta.tipo}
          notas={correlatividad?.notas?.find((n) => n.ventaId === dialogoVenta.ventaId)}
          bloqueo={bloqueo}
          alTerminar={() => alCambiarMontos(dialogoVenta.tipo === "cero" ? COR.puestaEnCero : COR.devuelta)}
          alCancelar={() => setDialogoVenta(null)}
          alRechazo={alRechazarVersion}
        />
      )}
      {periodoValido && dialogoVenta?.tipo === "historial" && (
        <HistorialVenta
          key={dialogoVenta.ventaId}
          clienteId={clienteId}
          periodo={periodo}
          ventaId={dialogoVenta.ventaId}
          clave={dialogoVenta.clave}
          origen={dialogoVenta.origen}
          alCerrar={() => setDialogoVenta(null)}
          alRechazo={alRechazarVersion}
        />
      )}

      {/* Datos para SUNAT de una venta (043, T8b): diálogo sobre todo lo demás; mismo permiso y estado que el alta manual. */}
      {puedeClasificar && escribible && edicionDatos !== null && (
        <div className={`${velo} flex items-center justify-center p-4`}>
          <EditarDatosSunatVenta
            key={`d|${edicionDatos.id}`}
            clienteId={clienteId}
            periodo={periodo}
            venta={edicionDatos}
            alTerminar={alEditarDatosGuardados}
            alCancelar={() => setEdicionDatos(null)}
            alFallar={() => recargarTrasCambio()}
          />
        </div>
      )}
    </main>
  );
}

// `useParams()` y `useSearchParams()` son datos de la URL en tiempo de petición: Next exige un límite de Suspense.
export default function Pagina() {
  return (
    <Suspense fallback={<main className="p-6 text-tinta-suave">Cargando…</main>}>
      <Ventas />
    </Suspense>
  );
}
