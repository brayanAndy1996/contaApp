# Spec 044 · Importar el archivo real del SIRE (ventas y compras)

Estado: hecha (2026-12-04; merge 6586a1e, PR #15). Aprobada por el usuario el 2026-12-03 (P-1 a P-8 con la recomendación (a)). Detalle: `cierre.md`.
Nivel de riesgo: A. Por 04 §2.1: (1) sí, un mapeo errado pone montos o clasificaciones donde no van; (2) sí, un archivo de otro contribuyente terminaría en el cliente equivocado; (3) sí, un corrimiento de columna no se ve en la grilla; (4) sí, son archivos subidos por el usuario (ZIP, codificaciones, filas raras). El lector ya pasó tres rondas adversariales en la 041; lo nuevo es la entrada por archivo.
Cubre: RF-051 (ventas: formato real de SUNAT) · RF-060, parte «o importarla» (compras), diferida por la 014 (DU-8) hasta conocer el formato real · HU-12 y HU-14.

## Objetivo
Hoy «Importar propuesta» de ventas solo acepta el formato **provisional** de la 013 (CSV o Excel con nombres de ContApp), bloqueado en producción. El archivo que el contador descarga del portal SIRE es distinto: TXT con `|` y 40 columnas en ventas u 80 en compras, a veces dentro de un ZIP. Por eso falla con `columnas_faltantes`. Además, **compras no tiene importación**.

Esta spec permite importar ese archivo real en ventas y en compras, sin credenciales de API. Reutiliza el lector de la 041, que ya conoce el formato.

## Alcance
- A1. **El lector pasa a un paquete nuevo, `packages/sire-archivo` (P-1 = b).** Lectura del TXT, encabezados, valores, mapeo de ventas y de compras, y extracción segura del ZIP, sin cambiar su lógica. `packages/sunat` los reexporta y la descarga sigue igual. Así el backend los usa sin depender de `packages/sunat`, como exige 03-arquitectura (P-1).
- A2. **Ventas:** «Importar propuesta» detecta el formato real (TXT o ZIP del SIRE) y lo mapea con A1. El formato provisional sigue funcionando igual. La vista previa, la confirmación de todo o nada y el complemento no cambian (P-3).
- A3. **Compras:** nueva pantalla «Importar propuesta» (`/clientes/<id>/compras/importar`), con vista previa por fila y confirmación.
  - Al confirmar, el archivo se guarda temporalmente y se encola el trabajo `sire.propuesta.importar`.
  - Ese trabajo usa el mismo persistidor que la descarga: reglas del motor, reglas aprendidas, gastos no deducibles, marcas del catálogo y obtención de XML (P-2).
- A4. **Solo del cliente y periodo elegidos:** si una fila trae otro RUC u otro periodo, se rechaza el archivo entero, en ventas y en compras (P-4).
- A5. **Producción:** el formato real se acepta en todos los entornos; el provisional sigue solo en desarrollo y pruebas (P-5).
- A6. **Topes:** los de la 041 para el ZIP y el TXT, más el tope del cuerpo de la petición (P-6).
- A7. **Origen:** la propuesta queda con `fuente = 'importacion'`, la columna que ya existe, y la auditoría registra la importación sin montos ni contenido.

## Fuera de alcance
- Enviar el archivo a SUNAT y el formato oficial de importación: specs 032 y la de formatos.
- Ampliar el modelo para exportaciones, IVAP, descuentos u operaciones gratuitas (P-7).
- Importar el registro ya presentado (5.51): no se pidió.
- Cambiar la descarga por API de la 041.

## Criterios de aceptación
- [x] CA-1: El archivo real de ventas de `fixtures/sire/http` (TXT, y el mismo dentro de un ZIP) muestra en la vista previa el mismo número de filas válidas y los mismos montos que la descarga de la 041 con ese archivo. Al confirmar se guarda como «importacion».
- [x] CA-2: Lo mismo en compras. El trabajo `sire.propuesta.importar` deja las compras con las mismas alertas y sugerencias (R-ISC, R-MIX, R-NEW, R-GP…) que la descarga del mismo contenido, y encola la obtención de XML.
- [x] CA-3: Un archivo con otro RUC, otro periodo, una columna faltante o un encabezado de otro libro se rechaza entero, con un mensaje claro y sin guardar nada. Las columnas en otro orden se aceptan, porque se leen por nombre (como en la 041).
- [x] CA-4: Con `NODE_ENV=production` el formato real se acepta y el provisional responde `layout_no_oficial`.
- [x] CA-5: Un ZIP que supera los topes de A6, con más entradas de las permitidas, malformado o con un TXT que no es UTF-8, se rechaza sin agotar la memoria del proceso.
- [x] CA-6: Una fila con monto en una columna sin equivalente (exportación, IVAP…) se trata como en la descarga de la 041 (P-7), con un mensaje que lo explica.
- [x] CA-7: Permisos y aislamiento como en la descarga: sin `sire.descargar` → 403; un cliente de otro estudio o no asignado → 404; periodo `generado` → 409.
- [x] CA-8: El archivo temporal de compras se borra al terminar el trabajo, al fallar y al eliminar el cliente (037). Nunca va a logs, a la auditoría ni a la respuesta.
- [x] CA-9: Las pruebas de la 041 siguen en verde después de mover el lector, y la regla de arquitectura «el backend no importa `packages/sunat`» sigue activa.
- [x] Casos reales aplicables: notas de crédito negativas, factura en USD con tipo de cambio y boletas sin documento, con los fixtures sintéticos de la 041.

## Dependencias
- Specs: 041 (lector y fixtures), 013 (importación de ventas), 014 (persistidor de compras), 008 (cola), 037 (purga del almacenamiento).
- Externas: ninguna; se usa el archivo que el contador baja del portal SIRE.

## Preguntas abiertas (recomendación entre corchetes)

**Decisión del usuario (2026-12-03): todas con la recomendación (a), salvo P-1 = (b) y P-8 ajustada (2026-12-04, T4): el archivo se borra al terminar, al fallar, al cancelar el trabajo y en la purga de la 037, sin caducidad de 24 h (el almacenamiento no lista objetos). Auditoría `compras.propuesta_importada` con migración y función como en la 035; el usuario aprobó actualizar el conteo de acciones y el inventario de `escalada.adv.spec.ts`. R-1 de la revisión (2026-12-04): tope descomprimido de 16 MiB solo para importar (la descarga de 041 no cambia). P-1 = (b) (2026-12-03, T1): `domain` prohíbe `node:*`, `Buffer` y `TextDecoder` (regla de 010 CA-12) y el lector los usa; el paquete nuevo lo mueve sin cambiar su lógica.**
- **P-1 · Dónde vive el lector.** [(a) En `packages/domain/src/sire-archivo/`, puro y reexportado por `sunat`. La extracción del ZIP usa `node:zlib`, que es cálculo y no IO.] (b) Un paquete nuevo `packages/sire-archivo`.
- **P-2 · Compras al confirmar.** [(a) Trabajo en la cola con el persistidor de la descarga: un solo camino y las mismas reglas.] (b) Guardar en el backend, lo que duplica reglas, XML e historial.
- **P-3 · Ventas.** [(a) Mantener el flujo síncrono de la 013 y sumar el formato real.] (b) Pasar ventas también a la cola, como compras.
- **P-4 · RUC o periodo ajeno.** [(a) Rechazar el archivo entero, como la 041.] (b) Ignorar solo esas filas.
- **P-5 · Producción.** [(a) Formato real sí; provisional solo en desarrollo.]
- **P-6 · Tamaño de subida.** [(a) Hasta 8 MB comprimido en ventas y compras, con los topes de descompresión de la 041.] (b) Otro valor.
- **P-7 · Columnas sin equivalente con monto** (exportación, IVAP, descuentos). [(a) Igual que la descarga: se rechaza el archivo con un mensaje que nombra la columna; ampliar el modelo va en otra spec.] (b) Importar e ignorar esos montos, con un aviso.
- **P-8 · Dónde guardar el archivo de compras hasta procesarlo.** [(a) En el almacenamiento, en un área por estudio y cliente, borrada al terminar, al fallar o a las 24 h, e incluida en la purga de la 037.] (b) En el cuerpo del trabajo de la cola, solo si el archivo es chico.
