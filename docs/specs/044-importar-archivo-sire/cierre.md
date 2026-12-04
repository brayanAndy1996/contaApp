# Cierre 044 · Importar el archivo real del SIRE (ventas y compras)

Nivel A · hecha el 2026-12-04 · merge `6586a1e` ([PR #15](https://github.com/brayanAndy1996/contaApp/pull/15)), con el CI completo en verde (PostgreSQL 17, E2E, cobertura e aislamiento). Evidencia por criterio: `resultados.md` (T8). Revisión final: `revision.md`.

## Entregado
- **Paquete nuevo `packages/sire-archivo`** (P-1 = b).
  - Contiene el lector del TXT y del ZIP del SIRE de la 041, movido sin cambiar su lógica, con sus errores y los tipos de fila.
  - También `detectarFormato`, `leerArchivoCompras`, `txtParaImportar`, el tope de filas y celdas, y `validarFilaCompraSire`.
  - `sunat` lo reexporta; `domain` y el frontend no pueden importarlo (eslint y `03-arquitectura`).
- **Ventas:** «Importar propuesta» acepta el TXT o ZIP del SIRE en todos los entornos. El formato provisional sigue solo en desarrollo.
- **Compras:** pantalla nueva «Importar propuesta» con vista previa.
  - Al confirmar, el archivo se guarda en `importaciones/{estudio}/{cliente}/` y se encola el trabajo `sire.propuesta.importar`.
  - El trabajo usa el mismo persistidor y complemento que la descarga.
  - El archivo se borra al terminar, en el último intento fallido, al cancelar, al quedar interrumpido y en la purga de la 037.
- **Rechazo entero:** RUC o periodo ajeno, columna faltante, otro libro, columna sin equivalente con monto, archivo que no es UTF-8 (también UTF-16).
- **Topes:** 8 MB de subida, 16 MiB descomprimido (R-1, decisión del usuario) y 20.000 filas. Las filas y las celdas se cuentan antes de leer.
- **Migraciones** (siguiente libre: **0100**):
  - 0098: auditoría `compras.propuesta_importada` con la función `compras_importacion_auditar`.
  - 0099: sin duplicados por trabajo.

## Decisiones del usuario
- 2026-12-03: P-1 a P-8 con la recomendación (a).
- 2026-12-03, T1: P-1 = (b), paquete nuevo, porque `domain` prohíbe `node:*`, `Buffer` y `TextDecoder`.
- 2026-12-04, T4: sin caducidad de 24 h (se borra también al cancelar). Auditoría como en la 035; aprobó actualizar el conteo de acciones (71) y el inventario de `escalada.adv.spec.ts`.
- 2026-12-04: R-1, tope de 16 MiB solo para importar.

## Prueba manual con un archivo real (T9)
- El usuario importó un ZIP real de ventas descargado por la API del SIRE.
- **Defecto encontrado:** el SIRE manda las boletas a consumidor final con `-` en «Tipo Doc Identidad» y «Nro Doc Identidad»; los fixtures las traían vacías. Las 24 filas salían «El documento de la contraparte no es válido.».
  - Corregido en `29affae2`: `-` se trata como vacío.
  - Afectaba también a la descarga real de la 041.
  - Prueba sintética: `importacion-sire-044.consumidor.int.spec.ts`. El archivo real no se copió al repositorio.
- **Mejora pedida por el usuario:** motivo nuevo `tipo_documento_invalido`, y los mensajes dicen qué se espera (`14569350`).
- **Resultado final con el archivo real:** 24 filas válidas y 0 con error.

## Hallazgos adversariales (todos corregidos)
- **Ronda 1, 6 hallazgos:**
  - H-044-1-1 (alta): ZIP que se expande antes del tope de filas.
  - H-1-2: TXT con línea vacía inicial.
  - H-1-3: archivo huérfano si el worker muere.
  - H-1-4: borrado antes del reintento.
  - H-1-5: latin1 en producción.
  - H-1-6: auditoría duplicada.
- **Ronda 2, 2 hallazgos:**
  - H-044-2-1 (alta): filas separadas solo por `\r` que se saltaban el tope.
  - H-2-2: UTF-16.
- Detalle en `resultados.md`.

## Revisión final del arquitecto
- Veredicto: aprobada con observaciones.
- R-1 a R-7 atendidas.
- R-8 aceptada: CA-1 compara contra `mapearVentas`, el mismo mapeo que usa la descarga.

## Límites conocidos
- Si el despachador descarta un trabajo por otra razón que no sea el acceso retirado, el archivo temporal queda hasta la purga del cliente.
- La vista previa no muestra el valor de la celda con error, por diseño (013): solo el motivo.
- La importación de compras acepta solo el formato real (TXT o ZIP); no hay formato provisional para compras.
