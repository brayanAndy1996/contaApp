import { obtenerSesion } from "./sesion";

// Excel de un periodo (spec 015, D-15; 059a, R-6). `api()` solo lee JSON, así que esta ruta usa `fetch` con las mismas
// cabeceras de sesión (`X-Estudio`) y entrega el archivo como `Blob` para guardarlo; nunca interpreta su contenido.

export interface ArchivoExcel {
  ok: true;
  status: number;
  archivo: Blob;
  nombre: string;
}

export interface RechazoExcel {
  ok: false;
  status: number;
  /** Código del servidor, `""` si no hubo, o `"respuesta_invalida"` si no hubo respuesta. */
  codigo: string;
  mensaje: string;
}

/** `rechazo` e `invalida` arman el error con los textos de cada libro; `ruta` va sin `/api`. */
export async function descargarExcel<E extends RechazoExcel>(
  ruta: string,
  nombrePorOmision: string,
  rechazo: (status: number, datos: unknown) => E,
  invalida: (status: number) => E,
): Promise<ArchivoExcel | E> {
  try {
    const sesion = await obtenerSesion();
    if (!sesion) return rechazo(401, null);
    const headers: Record<string, string> = {};
    if (sesion.estudioActivo) headers["X-Estudio"] = sesion.estudioActivo.id;
    const respuesta = await fetch(`/api${ruta}`, {
      method: "GET",
      credentials: "same-origin",
      headers,
    });
    if (!respuesta.ok) {
      let cuerpo: unknown = null;
      try {
        cuerpo = JSON.parse(await respuesta.text()) as unknown;
      } catch {
        cuerpo = null;
      }
      return rechazo(respuesta.status, cuerpo);
    }
    const archivo = await respuesta.blob();
    const disposicion = respuesta.headers.get("content-disposition") ?? "";
    const nombre = /filename="([A-Za-z0-9._-]{1,100})"/.exec(disposicion)?.[1] ?? nombrePorOmision;
    return { ok: true, status: respuesta.status, archivo, nombre };
  } catch {
    return invalida(0);
  }
}
