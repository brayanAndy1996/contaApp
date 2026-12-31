"use client";

import {
  columnasVisiblesVenta,
  MENSAJES_VENTAS as M,
  NOMBRE_TIPO_COMPROBANTE,
  type ResumenVentasConEstado,
} from "../../lib/ventas";
import {
  Alert,
  Card,
  CardDescription,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui";

// Resumen de ventas en soles (spec 013, D11; RF-056). Todas las cifras las calcula el servidor (con
// notas de crédito restando y USD convertido); aquí solo se muestran las cadenas recibidas.

export function ResumenVentas({ resumen }: { resumen: ResumenVentasConEstado | null }) {
  const columnas = columnasVisiblesVenta(resumen?.columnasEnUso);
  // Con las columnas de la 060 la tabla se aprieta (menos relleno y cabeceras en dos líneas si falta sitio),
  // para que el Total se vea sin desplazar desde 1280 px. Los montos no se parten; bajo 1440 px van a 13 px.
  const apretada = (resumen?.columnasEnUso?.length ?? 0) > 0;
  const relleno = apretada ? "px-1" : "px-2";
  const cuerpo = `${relleno} py-1.5${apretada ? " max-[1439px]:text-[13px]" : ""}`;
  const cabecera = `${relleno} py-1.5${apretada ? " whitespace-normal align-bottom" : ""}`;
  return (
    <Card aria-label="Resumen">
      <CardTitle>Resumen</CardTitle>
      <CardDescription>{M.importesEnSoles}</CardDescription>
      {resumen && resumen.avisos.includes("usd_sin_tipo_cambio") && (
        <Alert tono="aviso" role="status">
          {M.avisoUsdSinTipoCambio}
        </Alert>
      )}
      {resumen && resumen.avisos.includes("usd_por_confirmar") && (
        <Alert tono="aviso" role="status">
          {M.avisoUsdPorConfirmar(resumen.porConfirmar ?? 0)}
        </Alert>
      )}
      {resumen && (resumen.excluidas ?? 0) > 0 && (
        <p role="note" className="m-0 text-sm text-tinta-media">
          {M.excluidas(resumen.excluidas ?? 0)}
        </p>
      )}
      {resumen && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className={cabecera}>
                Tipo
              </TableHead>
              <TableHead scope="col" className={`${cabecera} text-right`}>
                Cantidad
              </TableHead>
              {columnas.map((clave) => (
                <TableHead key={clave} scope="col" className={`${cabecera} text-right`}>
                  {M.campos[clave]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {resumen.porTipo.map((t) => (
              <TableRow key={t.tipo}>
                <TableHead
                  scope="row"
                  className={`border-b-0 text-sm font-normal text-tinta ${cuerpo}`}
                  title={NOMBRE_TIPO_COMPROBANTE[t.tipo]}
                >
                  {t.tipo}
                </TableHead>
                <TableCell numerico className={cuerpo}>
                  {t.cantidad}
                </TableCell>
                {columnas.map((clave) => (
                  <TableCell key={clave} numerico className={cuerpo}>
                    {t[clave]}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow className="border-t border-linea">
              <TableHead scope="row" className={`border-b-0 text-sm font-bold text-tinta ${cuerpo}`}>
                Total
              </TableHead>
              <TableCell numerico className={cuerpo}>
                {resumen.total.cantidad}
              </TableCell>
              {columnas.map((clave) => (
                <TableCell key={clave} numerico className={cuerpo}>
                  {resumen.total[clave]}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </Card>
  );
}
