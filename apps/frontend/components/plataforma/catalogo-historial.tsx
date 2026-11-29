import { fechaHoraLima } from "../../lib/fechas";
import { MENSAJES_CATALOGO as M, textoDeCambio, type HistorialCatalogoDto } from "../../lib/catalogo";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";
import { CABECERA, CELDA, FILA, MARCO_TABLA } from "../gastos/estilos";

// Historial de un proveedor del catálogo (spec 033, D-3): una fila por cambio, el más reciente primero (el servidor ya lo
// ordena), con acción, fecha en hora de Lima y los valores de antes y después. Todo texto del servidor se pinta como texto.

export function CatalogoHistorial({ items }: { items: HistorialCatalogoDto[] }) {
  if (items.length === 0) return <p className="m-0 text-tinta-media">{M.sinHistorial}</p>;
  return (
    <div className={MARCO_TABLA}>
      <Table desplazable={false} role="table" aria-label={M.tituloHistorial} className="max-md:block">
        <TableHeader role="rowgroup" className="max-md:sr-only">
          <TableRow role="row" className="hover:bg-transparent">
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.fecha}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.accion}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.antes}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.despues}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="max-md:block">
          {items.map((c, i) => (
            <TableRow key={`${c.ocurridaEn}:${i}`} role="row" className={FILA}>
              <TableCell role="cell" data-etiqueta={M.columnas.fecha} className={CELDA}>
                {fechaHoraLima(c.ocurridaEn)}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.accion} className={CELDA}>
                {M.accion[c.accion]}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.antes} className={CELDA}>
                {textoDeCambio(c.antes)}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.despues} className={CELDA}>
                {textoDeCambio(c.despues)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
