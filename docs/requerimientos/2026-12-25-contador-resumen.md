<!--
Documento del contador (25 de diciembre de 2026), copiado sin cambios desde la línea siguiente al cierre de este comentario.
Resumen de los otros dos documentos de la misma fecha. Si algo difiere, mandan ellos.
-->

# ContApp SIRE — Resumen de cambios

**Para:** equipo de desarrollo de ContApp
**Fecha:** 25 de diciembre de 2026
**Qué es:** la lista de cambios acordados con el contador. El detalle y los criterios de aceptación están en los documentos completos; si algo difiere, **mandan esos documentos**.

- **Ventas:** `requerimientos-sire-ventas-rvie.md`
- **Compras, IGV y prorrata:** `requerimientos-sire-igv-prorrata.md`

---

## 1. Reglas que valen para todo

- El app **avisa y propone; nunca bloquea ni obliga**. El contador decide.
- Los motivos son sugeridos, no obligatorios.
- No inventar datos: si falta uno, se pide.
- Nada se da por completo sin evidencia descargada de SUNAT.
- Todo cambio queda en auditoría con el valor anterior y el nuevo.
- **Cancelar no guarda nada**, en ninguna ventana.

---

## 2. Cambios en ventas

| Cambio | Qué debe hacer el app | Sección (Ventas) |
|---|---|---|
| Falta la última factura | Avisar también cuando falta el último número de una serie, no solo los saltos | 1.2 |
| Subir lo emitido | Aceptar Excel, CSV, XML o ZIP. Es opcional y solo sirve para comparar | 1.3 |
| Archivo incompleto | Preguntar si contiene todo lo del mes; si no, mostrar "revisión parcial" | 1.3 |
| Comparar con SUNAT | Mostrar diferencias de monto, fecha o estado, y las ventas que están en un solo lado | 2 |
| Anuladas | Se anotan en ventas: no avisar como error. Avisar solo si el estado no coincide | 4 |
| Boletas | Revisar correlativos y avisar si el total supera S/ 700 sin documento del cliente | 6 |
| Agregar una venta que falta | El contador pulsa "Agregar"; el app prepara el camino que admite SUNAT | 8 |
| **Modificar una venta** | Fecha, tipo, base, IGV, cliente y documento, con botón "Volver a lo de SUNAT" | 8.1 |
| **Excluir una venta** | Preparar el reemplazo sin esa venta, avisar el efecto en el IGV y permitir volver a incluirla | 8.1 |

**Qué camino usa el app ante SUNAT, antes de generar:**

| Situación | Camino |
|---|---|
| No hay cambios | Aceptar la propuesta |
| Se agrega un comprobante físico o se corrige el tipo de cambio | Complementar |
| Falta un comprobante electrónico del mismo mes, o se modifica o excluye una venta | Reemplazar |

---

## 3. Cambios en compras

| Cambio | Qué debe hacer el app | Sección (Compras) |
|---|---|---|
| Clasificar | Destino DG, DGNG o DNG por fila o en lote, con el motivo de la sugerencia | 1.3 |
| Excluir | Motivo sugerido. Reconocer lo que ya se excluyó el mes anterior | 1.6 |
| Notas de crédito | No se pueden excluir de la propuesta: explicarlo y ofrecer el reemplazo | 1.6 |
| Compra olvidada en un periodo generado | Mostrar tres opciones: ajuste posterior (sugerido), anotar en un periodo posterior o dejarlo pendiente | 1.9 |

---

## 4. Presentar a SUNAT

- La **generación final la hace el contador en SOL**. El app llega hasta el preliminar.
- El botón se llama **"Dejar listo para generar"**. No usar "Enviar a SUNAT" ni "Generar".
- Al volver, el contador pulsa "Ya lo generé" y el app comprueba con SUNAT.
- Resultados posibles: cargado completo, carga incompleta, rechazado o pendiente de confirmar.
- Si SUNAT no responde, queda pendiente de confirmar; nunca se asume que salió bien.
- Después de generar no se reenvía: se propone el ajuste posterior.

Detalle: documento de compras, 1.7-A, 1.8, 1.9 y Apéndice A.

---

## 5. Prorrata e IGV

- El contador decide qué ventas **inafectas** cuentan. Mostrar el porcentaje con y sin ellas.
- Porcentaje con 2 decimales; casilla 173 con 4 decimales.
- Las exportaciones suman arriba y abajo de la fórmula.
- Las compras y ventas excluidas no entran en ningún cálculo.
- Desde cada total se pueden ver los comprobantes que lo forman.
- Las casillas del 621 se muestran como guía para comparar.
- Si algo cambia después de confirmar el IGV, avisar con el monto anterior.

Detalle: documento de compras, secciones 2 y 3, y Apéndice F.

---

## 6. Orden sugerido

1. Registro de ventas y compras con modificar, excluir y auditoría.
2. Subir lo emitido, faltantes y comparación.
3. Prorrata e IGV.
4. Preliminar, ticket y comprobación con SUNAT.
5. Ajuste posterior.

---

## 7. Por confirmar antes de usarlo con clientes

No inventar la respuesta: dejarlo como parámetro o probarlo con una empresa real.

| Punto | Con quién |
|---|---|
| Reemplazar la propuesta de ventas sin un comprobante que SUNAT ya tiene | Empresa real |
| Incluir por reemplazo un electrónico del mismo mes | Empresa real |
| Ajuste posterior para una compra olvidada, y en qué mes va el crédito | SUNAT o empresa real |
| Descarga del XML (`consultacpe` es experimental) | Empresa real; mantener la carga manual |
| Descarga del registro de compras ya generado | Manual de SUNAT, Compras v29 |
| Rutas y códigos de la API | Manuales vigentes: Compras v29 y Ventas v32 |
| Tolerancia de redondeo, tipo de cambio de un día sin publicación y venta de activo fijo en la prorrata | Contador |
| Casillas del 621 para 10.5% y 15% | Formulario vigente |
