# Investigación · Conexiones reales para los adaptadores simulados de SUNAT

Estado: **investigación, no es spec** (2026-11-30). No cambia código. Cada recomendación necesita su propia spec aprobada (CLAUDE.md).
Puertos: `SolAuth`, `SolPortal`, `SolEmitidos`, `ConsultaRuc` y `XmlProvider` (`packages/sunat/src/puertos.ts`). Hoy solo el SIRE es real (041, `SIRE_CLIENT=http`).

## 0. Cómo leer este documento
- **[V]** = verificado en una fuente oficial abierta durante la investigación (enlace en §8).
- **[B]** = solo visto en fragmentos de buscador o en fuentes de terceros. Hay que confirmarlo antes de la spec.
- **[I]** = inferencia propia. Se resuelve con un *spike* o con una prueba de contrato manual que corre el usuario.
- No se usaron credenciales reales ni se llamó a servicios autenticados. Las únicas descargas fueron manuales públicos, las cabeceras HTTP del padrón y su primera línea (el encabezado, sin datos de contribuyentes).
- El entorno cloud bloqueaba los dominios de SUNAT. Para leer los manuales se agregaron `www.sunat.gob.pe`, `orientacion.sunat.gob.pe`, `cpe.sunat.gob.pe` y `e-consultaruc.sunat.gob.pe` a los hosts permitidos del entorno «contaApp». No se agregaron `e-menu.sunat.gob.pe`, `api-seguridad`, `api.sunat.gob.pe`, `api-cpe` ni `e-factura.sunat.gob.pe`, así que lo que dependa de ellos queda en [B]/[I].

## 1. Resumen
| Puerto | ¿Hay API oficial? | Recomendación | Riesgo de la spec |
|---|---|---|---|
| `ConsultaRuc` | No para la ficha RUC. Sí hay un **padrón reducido** público descargable, pero sin CIIU [V]. La estadística por CIIU del SIRE (RCE **5.57**) **no devolvió datos** en ninguna prueba, ni por API ni en la web [V, probado §2.7] | Padrón reducido local para razón social, estado y condición. **CIIU manual** (cliente y proveedores), y un tercero de pago solo si el volumen lo exige (P-1) | B (ver P-1) |
| `SolAuth` | No para «login SOL». El token del SIRE ya valida la clave, pero eso lo hace `verificar_sire` | Login en SOL con navegador, dentro de la spec base de SOL. No se crea una vía aparte por token | A (junto con la base SOL) |
| `SolPortal.listarMensajes` / `obtenerMensaje` | No encontrada [B]. El buzón solo está en el portal | Playwright con usuario secundario de perfil mínimo | A |
| `SolPortal.obtenerDeclaraciones621` | No para la declaración presentada. **Sí: el reporte de casillas comparado del SIRE** (RVIE 5.23, `tipoReporte=2`) trae las bases de la DDJJ **original** por casilla y su número de orden [V, probado §2.7]. El **coeficiente usado (173) no sale** del SIRE si se calculó en el PDT [V, probado] | **Prorrata desde el SIRE** como origen «SIRE» (12 reportes por cliente, sin navegador). **Con rectificatorias trae la original** [V, probado]: lo vigente y la 173 quedan manuales, o por navegador (PDT) más adelante | A |
| `SolEmitidos` | Parcial: API SIRE RVIE **5.19 «descargar no incluidos»** y 5.20 resúmenes [V]. Responden; «sin datos» = 422/1070 [V, probado]. No hubo un caso con datos | 5.19/5.20 como complemento de la propuesta RVIE (041). Su formato con datos queda para la prueba de contrato. Si no cubre el caso de la boleta 291, Playwright en «Consulta de comprobantes» | B |
| `XmlProvider` | No hay API que devuelva el XML de un comprobante recibido. Los servicios de consulta dan validez o CDR [V] | Mantener `mock` más «Subir XML». Si se automatiza: Playwright por comprobante en SOL [I]. IMAP como opción futura | A |

**Conclusión principal.** Fuera del SIRE, SUNAT no publica API para el buzón, la declaración presentada, la ficha RUC ni la descarga de XML. La suposición de la spec 023 (Playwright sobre SOL) se mantiene para el **buzón**. Los manuales SIRE Compras v28 y Ventas v30 (§2.6) muestran que **la API SIRE ya autenticada (041) cubre parte de lo demás**, y conviene usarla antes que el navegador:
- el **padrón reducido** para el RUC. El CIIU por **RCE 5.57** se probó y no devuelve datos (§2.7);
- **RVIE 5.19/5.20** (y RCE 5.37) para los emitidos o excluidos;
- **RVIE 5.23 / RCE 5.41** (casillas) y **RCE 5.14** (FV0621, coeficiente de prorrata) para la prorrata.

Todo eso hay que probarlo con Postman antes de la spec.

## 2. Hechos transversales
1. **Credenciales de API.** El client_id y el client_secret se generan en Menú SOL › Credenciales de API SUNAT, **una aplicación por API**. Cada una tiene su propio `scope` [V]:
   - SIRE: `https://api-sire.sunat.gob.pe` (manual RVIE v32 §5.1).
   - Consulta Integrada de CPE: `client_credentials`, sin clave SOL, con scope `https://api.sunat.gob.pe/v1/contribuyente/contribuyentes` en `api-seguridad…/clientesextranet/{client_id}/oauth2/token/`.
   - Plataforma de Confirmación RHE/FE: scope `https://api-cpe.sunat.gob.pe`, en `…/clientessol/{client_id}/oauth2/token/`.
   - El token del manual de Confirmación dura «actualmente 1 hora» [V].
2. **No hay API de buzón, declaraciones ni ficha RUC.** No aparecen en la lista oficial «Servicios WEB disponibles» de cpe.sunat.gob.pe, que solo menciona servicios de emisión y, como servicios de consulta, `billValidService` (validez) y `billConsultService` (CDR y estado de envío) [V]. Tampoco aparecieron en la búsqueda [B]. Un «no existe» no se puede verificar al 100 %: queda como pregunta P-9 para la mesa de ayuda de SUNAT o un contacto del gremio.
3. **Responsabilidad por la clave SOL.** La RS 109-2000/SUNAT, art. 6, dice que «se entenderá que la operación ha sido efectuada por el deudor tributario» siempre que se use su código de usuario y su clave SOL, incluidos los usuarios secundarios [V]. La página de usuarios secundarios lo repite: lo que hagan «se considerarán realizados por tu persona» [V]. Los usuarios secundarios dan acceso a **opciones** concretas de consultas y trámites [V]. En lo que se pudo leer no hay una prohibición expresa de automatizar ni de que accedan terceros, pero **no se revisaron los términos de uso de la pantalla de login de SOL** (`e-menu` sigue bloqueado) [I]. La recomendación legal es un **mandato escrito** del cliente al estudio y un **usuario secundario con perfil mínimo** por cliente (P-2).
4. **Notificaciones en el buzón.** Desde el 1-3-2023 (DL 1523), la notificación electrónica se considera efectuada en la **fecha de depósito** en el buzón SOL y surte efecto desde el día hábil siguiente [V]. Marcar un mensaje como leído **no cambia plazos legales**: el riesgo de RF-126 es operativo (el cliente o su contador ya no ven el mensaje como «nuevo»), no de plazo [I]. Esto refuerza la alerta por fecha de depósito de 023.
5. **Protección anti-bots.** La Consulta RUC (`e-consultaruc.sunat.gob.pe`) respondió **403 con un desafío de Cloudflare** («Just a moment…», `challenges.cloudflare.com`) a un GET simple, con y sin User-Agent de navegador [V, 2026-11-30]. No se probó el login de SOL (`e-menu`, `api-seguridad`). Es probable que tenga protección parecida [I], y el *spike* de la base SOL tiene que medirlo antes de comprometerse.

6. **Manuales SIRE subidos por el usuario** (Compras RCE v28 y Ventas RVIE v30, PDF locales; la v30 tiene la misma lista de servicios que la v32 publicada) [V]. Servicios de **lectura** que importan aquí, todos con el token del SIRE que ya existe:

   | Servicio | Método y ruta (`api-sire.sunat.gob.pe/v1/contribuyente/migeigv/libros/…`) | Qué da | Para |
   |---|---|---|---|
   | RCE **5.57** Reporte estadístico de compras por CIIU | GET `rvierce/estadistica/web/resumenestadistico/exporta?numRuc=…&perTributario=…&numRucProveedor=…&codTipoArchivo=0\|1&codTipoReporte=4&codLibro=080000` | Archivo `estadisticaPorCIIUProveedor.txt` con `CIIU\|Monto\|Porcentaje`; el ejemplo trae `4690 VENTA POR MAYOR\|…`: **4 dígitos + descripción**. Filtra por proveedor | CIIU del **proveedor** (027 S2 y S4) |
   | RCE **5.14** Consultar FV0621 | `rce/propuesta/web?periodoSeleccionado={per}` (el ejemplo agrega `&tipoInfo=FV0621`). **El manual dice `PUT`** | `factprorrata` (coeficiente de prorrata), `valorRCF` (reintegro) y `valorCFE` (crédito fiscal especial) | `prorrataUsada` (026) |
   | RVIE **5.23** / RCE **5.41** Reporte de casillas | GET `rvierce/casillas/e/casillaspropuestas/{per}/reporte/{tipoReporte}/{tipoDescarga}`; `tipoReporte` 1 = preliminar, 2 = **comparada**; txt, xls o pdf | Casillas del 621 que arma el SIRE. Anexo V de Ventas: **100/101** ventas gravadas (base/tributo), 102/103 descuentos, **105** no gravadas, **106** exportaciones facturadas, 109 no gravadas sin efecto en ratio, 112 otras ventas, 131 total tributo | Montos de ventas de la prorrata (026) |
   | RVIE **5.19** No incluidos / RCE **5.37** Excluidos | GET `rvie/propuesta/web/noincluidos/{per}/exportanoincluidos?…` · `rce/propuesta/web/excluidos/{per}/exportaexcluidos?…` (ticket → descargar archivo) | Comprobantes que SUNAT dejó fuera de la propuesta. «Solo aplicable para CP excluidos del **periodo vigente**» | Emitidos (035) |

   Cuidados:
   - **5.14 figura como `PUT`**, y su vecino **5.13 «actualizar coeficiente de prorrata»** también es un `PUT` (`…/{per}/grabacreditofiscal`) que **escribe** el coeficiente en el FV0621 del contribuyente. En Postman solo se prueba 5.14 con **GET**. Si SUNAT exige `PUT`, se frena y se pregunta: un `PUT` en esa familia puede tener efecto [I].
   - Los manuales no publican límites de uso (no hay mención de cupos ni de 429). Solo `cntlimite` en los reportes de inconsistencias [V].
   - Los ejemplos de los manuales traen RUC de muestra: no se copian a fixtures.

7. **Resultados de Postman (diciembre 2026)** [V, corridos por el usuario]. Hay tres empresas, citadas solo con alias:
   - **E1:** la propia del usuario.
   - **E2:** vende solo exonerado, en la Amazonía. Todas sus compras gravadas van en DNG.
   - **E3:** persona natural con ventas no gravadas. Su PDT 621 declara un coeficiente de prorrata en la casilla 173.

   Las respuestas reales no están en el repo; aquí van solo formas y coincidencias.

   | Petición | Resultado | Conclusión |
   |---|---|---|
   | I-1 RVIE 5.19 no incluidos (E1 y E2, periodo vigente y anterior) | 422, `cod` **1070** «No se ha encontrado información…» | El servicio responde y el token sirve. **«Sin datos» llega como 422, no como 200 vacío**: el adaptador debe leerlo como lista vacía. Falta ver un caso con datos (es raro) |
   | I-2 RVIE 5.20 resumen de no incluidos (E1 y E2) | 422 / 1070 | Igual que I-1 |
   | I-3 RCE 5.37 excluidos (E1 y E2, sin excluidos) | 200 `{numTicket}`. El estado se queda en `01` «Cargado» **por días** (más de 4). `codProceso` **97** «Exportar comprobantes excluidos» | **Así se ve «sin datos» en 5.37**: el ticket nunca termina. El adaptador necesita un plazo máximo y, al vencer, tratarlo como «sin excluidos (no confirmado)» |
   | I-3 RCE 5.37 excluidos (**E4**: el contador dejó 1 factura excluida a propósito en el periodo vigente) | Ticket en **06 «Terminado» en segundos**, `archivoReporte` con `…-excluidos.zip` y `codTipoAchivoReporte` `00`. Se descarga con el mismo `archivoreporte` de 041 | ✅ Funciona. **La factura excluida no aparece en la propuesta** del mismo periodo (5.34): excluido significa «fuera de la propuesta». Formato en el detalle de abajo |
   | I-4 casillas `tipoReporte=1` preliminar (E1, E2, E3; periodo declarado) | 422 / 1070 | El preliminar ya no existe una vez generado el registro: solo sirve antes de declarar |
   | **I-4 casillas `tipoReporte=2` comparada** (E2 y E3; periodo declarado) | **200, TXT** con dos bloques | **El hallazgo principal** (ver abajo) |
   | I-5 RCE 5.14 FV0621 con **GET** (E1; E3 en dos periodos) | 422, `cod` **1013** (mismo texto que 1070) | **Acepta GET** (no 405), así que P-12 queda resuelta sin `PUT`. Pero en E3 no devuelve el coeficiente que sí está en su PDT. Ver abajo |
   | I-6 RCE 5.54/5.56/5.57 estadísticas (E2; `codTipoReporte` 1, 3 y 4; con y sin filtro de proveedor, `numRucProveedor` y `numRucproveedor`; varios periodos) | **204 sin cuerpo** en todas | La web del SIRE («RCE › Información Estadística») muestra lo mismo: «No se ha encontrado registros» y monto total 0 en periodos de 2025 y 2026, incluido el vigente, aunque la empresa sí tiene compras registradas. La pantalla no tiene ningún botón para generar el reporte. **El 204 equivale a «sin registros»** y la estadística no sirve como fuente del CIIU |

   **Formato del archivo de excluidos (5.37) frente a la propuesta (5.34)**, con un caso real:
   - Los dos traen el mismo encabezado de 80 columnas del RCE (campos 1 a 41 y CLU1 a CLU39). Cambian algunos nombres (`ID Proyecto Operadores` frente a `…/Partícipes`, dobles espacios); el lector de 041 ya normaliza los espacios.
   - **Excluidos:**
     - El encabezado termina en `|`, pero **la fila trae solo 41 celdas** (corta en «Incal», sin los CLU).
     - Montos **sin decimales fijos** (`0`, un decimal o ninguno) y tipo de cambio vacío en PEN.
     - **El lector de TXT de 041 (`leerTxt`) rechazaría este archivo** con `fila_invalida`, por el número de celdas. Si se usa 5.37, hay que aceptar filas cortas que terminen después de «Incal».
   - **Propuesta:** 80 celdas en cada fila, sin `|` final, montos con 2 decimales y tipo de cambio `1.000` en PEN. Hay comprobantes con fecha de emisión de meses anteriores y documentos tipo 07, 30 y 42, con «Incal» = 1 en los tipo 42.
   - Los dos en UTF-8 y con fin de línea LF.

   **Formato del reporte comparado (I-4, tipo 2):** TXT separado por `|`, con un bloque **Ventas** y uno **Compras**.
   - **Encabezado de cada bloque:** `Casilla | RVIE contribuyente (o Preliminar RCE) | Inconsistencias | Propuesta SUNAT | DDJJ N° {número de orden} | Diferencia Propuesta vs DDJJ`, seguido de una línea de guiones.
   - **Una fila por casilla:**
     - Ventas: 100, 101, 154, 155, 102, 103, 160–163, 106, 127, 105, 109, 112, 340, 131.
     - Compras: 107, 108, 156, 157, 110, 111, 113, 114–117, 119, 120, 122, 178, 172, **173**, 140.
     - Algunas **subfilas sin número de casilla** desglosan por tasa del 18 % y del 10 %.
   - **Montos con coma de miles** (`1,234.50`) y celdas vacías donde la columna no aplica.
   - La columna DDJJ va **redondeada a soles** (diferencias de céntimos contra la propuesta).
   - En el bloque Compras el encabezado dice `DDJJ N° 0`, pero la columna trae valores.

   **Contra el PDT 621 de E3** (constancia en PDF, comparada a mano):
   - Coinciden las casillas 105, 113 y 120.
   - **No coincide la 173**: el PDT declara un coeficiente, pero el reporte trae 0.00 en todas sus columnas y 5.14 da 1013. **El coeficiente que se usó en la declaración no sale del SIRE**, al menos cuando el contribuyente lo calcula en el PDT y no lo registra en el SIRE.

   En E2, la 105 y la 113 coinciden con sus registros (el 173 = 0 es coherente: solo vende exonerado).

   Esto coincide con lo que confirmó el contador que hizo las pruebas: **la prorrata no se registra en el SIRE, se registra directamente en el PDT 621**. FV0621 vacío y 173 = 0 son lo esperado, no una falla.

   **Rectificatoria (E3, un periodo con original y sustitutoria presentadas el mismo día; la sustitutoria cambia la casilla 100):**
   - El reporte comparado muestra **«DDJJ N°» de la original** y la casilla 100 con **el monto de la original**. **No muestra la declaración vigente.**
   - Puede que muestre la DDJJ asociada al registro del SIRE o la primera presentada [I]. En cualquier caso, **el reporte no sirve para saber qué está vigente**.
   - La columna DDJJ trae **solo bases**. Los tributos (101, 108, 131, 178, 140) vienen en 0.00 aunque la constancia los declare. Para la prorrata no importa, porque solo usa bases.

   **Qué significa para 026:**
   - El reporte comparado trae, por mes, las bases que pide la ventana de 12 meses: gravadas (100), exportaciones (106 y 127, **separadas**, lo que resuelve R-2b), no gravadas (105) y sin efecto en ratio (109). Con 12 llamadas por cliente se arma la ventana **sin navegador**.
   - **Pero no es «declarado vigente»**: con rectificatorias o sustitutorias trae la original. No puede ocupar el origen «declarado» de 026 (R-5). Es un origen **«SIRE»** más fiable que el registro de ventas solo, y deja el coeficiente como **provisional**, con la advertencia de revisar los meses rectificados.
   - Lo **vigente** (bases rectificadas y prorrata usada 173) solo sale del **PDT 621**: manual (026 R-5 y R-8) o por navegador (opción B).

8. **Contraste con versiones anteriores de los manuales (2026-12-05)** [V, manual]. El usuario subió *SIRE Compras v22* (05/03/2024), *SIRE Ventas v25* (05/06/2025) y *Consulta Integrada de CPE v2.0.1*. Son **más antiguas** que las del punto 6 (v28 y v30/v32), o equivalentes (Consulta Integrada v2.0): la fuente para las specs siguen siendo las nuevas, y estas sirven solo de contraste. Se leyeron los servicios de envío, ticket, descarga, los anexos y el cliente TUS de ejemplo, y completo el de Consulta Integrada; no las ~260 páginas de los dos del SIRE. Los números de sección de este punto son los de v22 y v25.

   **Confirman lo que ya hace 041:**
   - Estados del ticket (Ventas, anexo III): 01 cargado, 02 validando, 03 procesado con errores, 04 procesado sin errores, 05 en proceso, 06 terminado. Coincide con `ticket.ts`.
   - Descargar archivo (Ventas 5.17): la v25 agregó `codLibro`, `perTributario`, `codProceso` y `numTicket`. El adaptador ya los envía.
   - El `cod` 1070 figura en las listas de errores 422 como «No se ha encontrado información…»: es el «sin datos» que ya se trata así.

   **Para la 032 (enviar a SUNAT, bloqueada por el formato oficial):**
   - `codOrigenEnvio` (P-2): el control de cambios de Compras v22 dice que el parámetro pasó «del valor 1 al valor 2 (indicador de servicio api)». Los ejemplos con 1 quedaron viejos; vale la tabla (2).
   - `codProceso` de compras (P-2): los metadatos del ejemplo de Compras 5.3, decodificados de base64, traen `codProceso` 87, `codLibro` 140000 y un nombre de archivo con `140400`. En el anexo I, 87 es «Importar CP en Ajustes Posteriores RVIE»: es un ejemplo de ventas pegado en el manual de compras. El mismo anexo lista **3** y **61** como «Reemplazo de la Propuesta», lo que respalda ventas 3 y compras 61. El `Demo.java` usa `codOrigenEnvio` 3 y `codProceso` 1: tampoco es referencia.
   - Nombre del archivo de ventas: 5.3 lo escribe literal, `LERRRRRRRRRRRAAAAMM0014040002OIM2.txt`, igual que `formatos-importacion-sire.md` §3.
   - Metadatos: la tabla de Ventas 5.3 no lista `numRuc`, pero su ejemplo sí lo envía (la tabla de Compras lo lista como obligatorio).
   - Ticket de la subida TUS: el cliente Java de ejemplo (`TusUploaderCustom.finishConnection`) lo lee del **cuerpo de la respuesta del último `PATCH`**. El plan de 032 decía «cuerpo o cabecera según el piloto»; esto apunta al cuerpo, a confirmar en el piloto [I]. El mismo cliente trata 401/403 y 422 tanto en el `POST` de creación como en el `PATCH`, y envía `Content-Type: application/offset+octet-stream` y `Expect: 100-continue`.
   - Errores para CA-9:
     - Registrar preliminar de ventas (5.9): 2293 sigue en etapa propuesta, 2294 ya está en preliminar registrado, 2295 ya generó el registro desde el portal.
     - Registrar preliminar de compras (5.4): 1008 ya está en el módulo de preliminar, 1009 ya fue generado.
     - Aceptar propuesta de compras con no domiciliados devuelve «Debe completar con el envío de los Comprobantes de pago no domiciliados»: es el estado `requiere_no_domiciliados`.

   **Servicios de lectura que aún no se usan** (candidatos; cada uno necesita Postman y su spec):
   - **Inconsistencias por comprobante** (Ventas 5.25; Compras 5.43 por montos totales y 5.44 por comprobante): lo que SUNAT observa de cada comprobante, por ticket. Podría alimentar los hallazgos del motor de correcciones [I].
   - **Consultar preliminares registrados** (Ventas 5.37, nuevo en v25): GET `rvierce/gestionlibro/web/registroslibros/consultapreliminaresregistro?page=…&perPage=…&perIni=…&perFin=…`. Dice si un periodo ya tiene preliminar; serviría para «Verificar en SUNAT» de 032 [I].
   - **RVIE por periodo** (Ventas 5.27): GET `rvierce/gestionlibro/web/registroslibros/descarga?perTributario=…&codOrigenEnvio=2&codTipoArchivo=0&codProceso=…&codLibro=140000` → ticket. Es el equivalente en ventas del registro presentado; el adaptador solo tiene el de compras (5.51). El ejemplo usa `codProceso` 23 y el anexo I tiene 74 «Descarga RVIE»: hay que probarlo, como pasó con el 70 de compras.

   **Consulta Integrada de CPE v2.0.1:** misma API que la v2.0 (§3.1 D y §3.4 C). Detalles que no estaban anotados:
   - Las observaciones avisan cuando el receptor del comprobante no es el RUC que consulta («Receptor del comprobante de pago NO corresponde con el número de RUC que invoca al servicio web») y cuando la fecha de emisión no coincide.
   - `monto` es obligatorio solo para comprobantes electrónicos.
   - `estadoCp`: 0 no existe, 1 aceptado, 2 anulado, 3 autorizado, 4 no autorizado. Tipos: 01, 03, 04, 07, 08, R1 y R7.
   - Posible uso: marcar compras anuladas o de proveedores no habidos, y confirmar un hueco de correlatividad [I]. Va de uno en uno, usa credenciales propias y el host `api.sunat.gob.pe`, que no está en `HOSTS_PERMITIDOS` del adaptador: necesitaría puerto y spec propios.

## 3. Por puerto

### 3.1 `ConsultaRuc.consultar` (RUC_CLIENT; specs 007a y 027)
**Necesita:** razón social, estado, condición y CIIU (4 dígitos o `null`). No necesita credenciales del cliente.

| Opción | Pros | Contras |
|---|---|---|
| **A. Padrón reducido RUC** (`padron_reducido_ruc.zip`, público) | Oficial, gratis y sin autenticación. Se actualiza a diario: la página dice «Actualizado al 30/11/2026» y la cabecera trae `Last-Modified` del mismo día [V]. TXT con `\|` y encabezado `RUC\|NOMBRE O RAZÓN SOCIAL\|ESTADO DEL CONTRIBUYENTE\|CONDICIÓN DE DOMICILIO\|UBIGEO\|…` [V]. Sin captcha, sin cupo y sin depender de un tercero. La consulta pasa a ser una búsqueda local, en milisegundos | **No trae CIIU** [V]. ZIP de **~396 MB** [V] y TXT de 11 a 14 millones de filas [B]. Hay que importarlo a diario o semanalmente (worker, COPY, tabla de plataforma). Codificación: el encabezado se lee bien en latin-1 [V]; confirmar UTF-8 o latin-1 en la spec |
| B. Consulta RUC web (e-consultaruc) | Es la única fuente oficial con la actividad económica (CIIU) [B] | **Cloudflare** [V]: hacer scraping exige un navegador y, aun así, puede bloquearse. Es frágil y va contra el uso previsto [I]. No se recomienda |
| C. Proveedor tercero (Decolecta, apis.net.pe, Factiliza…) | API HTTP con token. Algunos dan la actividad económica [B] | Precio, cupo y formato del CIIU sin verificar [B]. Sus datos vienen probablemente del scraping de B [I]. Es otra API key de plataforma que hay que custodiar. Le envía a un tercero el RUC de los proveedores de los clientes (dato público, pero hay que declararlo) |
| D. Consulta Integrada de CPE | Oficial. Da `estadoRuc` y `condDomiRuc` [V] | Solo junto con un comprobante (RUC emisor, tipo, serie, número, fecha, monto) y sin razón social ni CIIU [V]. No sirve como consulta de RUC |
| **E. SIRE RCE 5.57** (estadística de compras por CIIU, filtrada por `numRucProveedor`) | Oficial, con el token del SIRE que ya existe y sin costo. Da el CIIU de 4 dígitos con descripción **del proveedor** [V, manual]. Justo lo que 027 consulta al llegar el XML de una compra | Solo proveedores con compras del cliente en ese periodo. **No da el CIIU del propio cliente.** Una llamada por proveedor (cientos por cliente, pero con la caché de 30 días de 027). No se sabe si es CIIU Rev. 3 o Rev. 4 (el ejemplo «4690 VENTA POR MAYOR» encaja con las dos) [I]. Exige credencial SIRE del cliente (`sire_api`), no solo `RUC_CLIENT` |

**Recomendación:** **A + E**, con C solo si hiciera falta.
- CIIU del **proveedor**: E.
- CIIU del **cliente**: un campo editable en la ficha (cambia muy poco), o C.
- `HttpConsultaRuc`, o un nombre como `PadronConsultaRuc`, lee una tabla `padron_ruc` de plataforma. No es dato de un estudio: no lleva `tenant_id`, igual que el catálogo global de 033. Solo la escribe una función de plataforma.
- Un trabajo programado del worker descarga e importa el padrón de forma atómica (tabla nueva y luego `RENAME`), con topes de tamaño como los del ZIP de 041.
- El CIIU sale de un `ProveedorCiiu`. La primera implementación es SIRE 5.57: corre en el worker con el token del cliente y el periodo de la compra. Sin credencial SIRE, `ciiu: null`: 027 ya lo tolera (S2, S3 y S4 dan 0). Ojo: el puerto `ConsultaRuc.consultar(ruc)` no recibe credencial ni periodo, así que E encaja mejor como **método nuevo** (o puerto nuevo) que como parte de `consultar`. Lo decide la spec.
- Si el RUC no está en el padrón → `ErrorDatos`. Si el padrón no está cargado o tiene más de N días → `ErrorTransitorio`.

**Qué necesita del usuario:** decidir si se compra un proveedor de CIIU (P-1) y, en ese caso, cuál y su API key, que se carga por el flujo de secretos del entorno y nunca en el repo. No hace falta ningún trámite en SOL.

**Riesgos:**
- Cambio del formato del TXT: se lee por nombre de encabezado, como 041 P-1.
- Disco y tiempo de importación en el servidor.
- Padrón de ayer frente a una baja de hoy (aceptable).
- Un CIIU del tercero sin revisión: ¿Rev. 3 o Rev. 4? 027 asume Rev. 4.

**Borrador de alcance (spec «RUC real»):**
- `RUC_CLIENT=padron`.
- Migración de `padron_ruc` y su metadato (fecha y filas).
- Trabajo `ruc.padron.importar` (cola propia, horario de madrugada): descarga con presupuesto y topes, ZIP seguro reutilizando `zip-seguro.ts` (subir tope por ser un caso conocido), lectura en flujo por encabezado y carga por COPY.
- `consultar` local.
- `ProveedorCiiu` detrás de una interfaz, apagado por defecto.
- Prueba de contrato manual (`RUC_CONTRATO=1`) que solo descarga el padrón y muestra formas (columnas, filas, codificación).

**Nivel propuesto: B.**
- (1) no: el RUC no mueve montos, y el CIIU solo alimenta sugerencias que siempre se confirman.
- (2) parcial: la API key del tercero es secreta, pero no hay datos de ningún estudio.
- (3) sí: un estado o un CIIU erróneo no se nota.
- (4) sí: archivo enorme, codificación y concurrencia con la importación.

Por la letra de §2.1 saldría A si se cuenta la API key en (2). Lo decide el usuario (P-1b).

### 3.2 `SolAuth.verificar` (SOL_PORTAL; spec 007b)
**Necesita:** saber si la combinación RUC + usuario + clave SOL es válida, sin efectos.

| Opción | Pros | Contras |
|---|---|---|
| A. Token OAuth `grant_type=password` (API SIRE u otra con `clientessol`) | Oficial, en JSON y ya implementado (041). Un 400/401 distingue una clave mala [V para el SIRE, por 041] | Exige client_id/secret: verifica la **combinación** SOL + API, no la clave SOL sola. Es justo lo que ya hace `credencial.verificar_sire` (007b D6). Además, un usuario secundario sin perfil SIRE fallaría aunque su clave sea correcta [I] |
| **B. Login en SOL con navegador** | Verifica exactamente lo que usarán el buzón, el PDT 621, los emitidos y el XML. Es el paso 1 de todos ellos | Posible captcha o Cloudflare [I]. ¿Bloquea la clave tras N intentos fallidos? [I]: por eso 01 §3 ya prohíbe reintentar con `ErrorCredencial`. Tarda segundos y depende del portal |
| C. Endpoint interno del login (`api-seguridad…/oauth2/loginMenuSol`) | Sería más rápido que el navegador | No está documentado [B]. Es ingeniería inversa: se cae sin aviso y es más débil legalmente [I] |

**Recomendación: B**, como parte de la spec base SOL (abajo), no como spec suelta. Hay que distinguir en el resultado:
- «clave rechazada» → `ErrorCredencial`, sin reintento;
- «usuario sin acceso a la opción» → `ErrorCredencial` con detalle `perfil_insuficiente`;
- «captcha o desafío» → `ErrorPortal` `captcha`, sin reintento, y alerta RNF-044;
- «portal caído» → `ErrorTransitorio`.

**Qué necesita del usuario:**
- Un RUC de prueba propio o de un cliente que lo autorice por escrito.
- Un **usuario secundario** creado en SOL › Administración Usuarios con solo las opciones necesarias: buzón, consultas de declaraciones y de comprobantes [V que existe; I el detalle del perfil].
- Correr la prueba de contrato en su máquina.

**Riesgos:**
- Bloqueo de la clave del cliente por intentos fallidos repetidos. Mitigación: nunca reintentar `ErrorCredencial` y no verificar más de 1 vez cada N min por RUC.
- Captcha.
- Cambios del portal.

### 3.3 `SolPortal` (specs 023, 024 y 026)
#### Buzón: `listarMensajes` y `obtenerMensaje`
| Opción | Pros | Contras |
|---|---|---|
| A. API oficial | — | No encontrada [B] |
| **B. Playwright sobre SOL** (Menú SOL › Buzón Electrónico) | La única vía para ver lo que ve el contribuyente. 023 ya modeló el contrato pensando en esto | Frágil ante cambios de HTML. Hay que confirmar si **listar** marca algo como leído [I]: por el diseño habitual, el listado no marca y abrir el detalle sí, pero no está verificado. Sesiones, tiempos y posible captcha [I] |
| C. App SUNAT / endpoints internos JSON | Quizá más estable que el HTML | No documentados ni soportados [B]. Mismo reparo legal que 3.2 C |
| D. Tercero que lo ofrezca | — | No se encontró ninguno documentado [B]. Si existiera, haría lo mismo que B con la clave del cliente en otra empresa (más exposición) [I] |

**Recomendación: B.** Selectores en un solo archivo (`sol/selectores.ts`, 03 §carpetas) y lectura de solo lectura:
- `listarMensajes` solo lee la tabla de la bandeja, nunca hace clic en un mensaje.
- `obtenerMensaje` abre el detalle y devuelve `marcaLeido = !leidoAntes`, comparando el estado del listado antes y después.
- La prueba de contrato **solo abre mensajes que ya están leídos en SUNAT**: así es solo lectura de verdad.
- Para comprobar que el listado no marca nada: listar, contar los no leídos, volver a listar y comparar.

**Rendimiento (riesgo aceptado en 023).**
- 720 clientes en 3 h son 15 s por cliente en serie, o 45 s con 3 navegadores en paralelo.
- Por cliente: login (≈5–10 s [I]), apertura del buzón y lectura de 1 o 2 páginas. Es alcanzable con 3 a 5 contextos de navegador **si no hay captcha** [I].
- Lo mide el *spike*. Si no se cumple, la frecuencia del plan baja o se reparte la franja.

#### Declaraciones: `obtenerDeclaraciones621`
| Opción | Pros | Contras |
|---|---|---|
| A. API oficial | — | No encontrada [B] |
| **B. Playwright en «Mis trámites y consultas › Consulta general» de declaraciones y pagos** | Oficial y del contribuyente | Consulta por tramos de **6 meses** y salida como **reporte PDF** descargable o enviado por correo [V]. Las casillas exigen la constancia de detalle (PDF o HTML) [B]. Leer el PDF es frágil y exige un parser con pruebas de nivel A |
| **C. SIRE RVIE 5.23 / RCE 5.41 «reporte de casillas»** + **RCE 5.14 FV0621** | API oficial, ya autenticada (041), sin navegador [V, manual]. Las casillas 100, 101, 105, 106 y 109 cubren los montos de ventas que pide `Declaracion621` (base e IGV gravados, no gravadas, exportaciones). 5.14 da `factprorrata`, que equivale a `prorrataUsada` [V, manual] | Son las casillas **que arma el SIRE**. El `tipoReporte=2` «comparada» quizá las cruza con lo declarado, pero el manual no lo explica [I]. No da número de orden, fecha de presentación ni rectificatorias. El IGV de adquisiciones DG/DGNG no figura en el anexo de casillas de ventas: habría que sacarlo del registro de compras (041) [I]. 5.14 figura como `PUT` (§2.6) |
| D. Ingreso manual (026 `prorrata_mes_manual`) | Ya existe | Trabajo del contador |

**Resultado de la prueba (§2.7):** C da las **bases**, pero **no la declaración vigente ni la prorrata usada**.
- `tipoReporte=2` trae la columna «DDJJ N° {número de orden}» con lo declarado por casilla, y coincidió con la constancia del PDT (105, 113, 120).
- **Con una sustitutoria trae la original**: número de orden y casilla 100 de la original.
- Solo trae bases; los tributos vienen en 0.00.
- `tipoReporte=1` solo sirve antes de declarar.
- La 173 vino en 0.00 aunque el PDT declaraba un coeficiente, y 5.14 (GET) devolvió 1013. La prorrata se registra en el PDT, no en el SIRE.

**Recomendación:**
- **Primero, «prorrata desde el SIRE»** (nivel A, sin navegador):
  - 12 reportes comparados por cliente;
  - bases de la columna DDJJ;
  - exportaciones de 106 y 127;
  - origen **«SIRE»**, con el coeficiente **provisional** y el aviso «si rectificaste algún mes, ingrésalo a mano».
  - Mejora 026 desde ya: hoy los meses sin PDT salen del registro de ventas y sin exportaciones separadas.
- **Después, B (PDT 621 por navegador)**, tras la base SOL y el buzón. Es la única vía automática para lo **vigente**: rectificatorias y prorrata usada (173). Mientras no exista, eso es manual (026 R-5 y R-8).

Dudas para la spec:
- ~~¿El número de orden del encabezado es el de la DDJJ vigente?~~ **No**: con una sustitutoria muestra la original (§2.7).
- ¿Qué trae el reporte para un mes **sin** declaración?
- ¿Por qué Compras dice `DDJJ N° 0`?
- ¿El reporte muestra la DDJJ asociada al registro del SIRE, o siempre la primera presentada? Se puede probar con una rectificatoria presentada días después.

Mientras tanto, la prorrata sigue con D.

**Qué necesita del usuario:**
- Un usuario secundario con opción de consulta de declaraciones.
- Un periodo con original y rectificatoria para la prueba de contrato.
- Una constancia de ejemplo **anonimizada a mano**, para fijar las casillas.

**Riesgos:**
- Leer mal una casilla mueve el coeficiente de prorrata (026 es nivel A).
- Cambio del formato del PDF.
- Prorrata no informada en el PDT (`prorrataUsada: null`).

**Borradores de alcance:**
- **Spec «SOL base + SolAuth real»** (nivel **A**: clave SOL en memoria del navegador, sesiones por cliente, captcha y concurrencia):
  - `SOL_PORTAL=playwright` y Chromium en la imagen del worker.
  - Pool de contextos con aislamiento estricto: un contexto por trabajo, sin caché ni cookies compartidas, cerrado en `finally`.
  - Login, detección de clave rechazada, perfil insuficiente, captcha y portal caído.
  - Presupuesto por operación y espera mínima por RUC (RNF-040).
  - Nunca capturas de pantalla ni HAR con datos; los logs no llevan valores.
  - Canarios de secretos como CA-12 de 041.
  - `MockSolPortal` y `MockSolEmitidos` siguen por defecto.
  - Prueba de contrato `SOL_CONTRATO=1` (login y logout, solo formas).
  - Antes que nada, un **spike de un día** que mida captcha, tiempos y la marca de leído.
- **Spec «Buzón SOL real»** (nivel **A**): `listarMensajes` paginado con cursor del portal (o número de página), `obtenerMensaje` con topes 023, conversión HTML→texto, `marcaLeido` medido. El contrato abre solo mensajes ya leídos.
- **Spec «PDT 621 real»** (nivel **A**): navegación y descarga del reporte, parser PDF/HTML → `Declaracion621` con `Money`, varias presentaciones por periodo. El contrato usa el periodo del usuario.

### 3.4 `SolEmitidos.listarComprobantesEmitidos` (spec 035)
**Necesita:** todo lo emitido por el cliente en un periodo, para encontrar lo que la propuesta RVIE no trajo (la boleta 291).

| Opción | Pros | Contras |
|---|---|---|
| **A. SIRE RVIE 5.19 «descargar no incluidos»** (`…/rvie/propuesta/web/noincluidos/{per}/exportanoincluidos`, ticket → 5.17) y **5.20 resumen** (`codTipoResumen` 3 = no incluidos) [V, v30 y v32]. RCE 5.37 «excluidos» es el equivalente de compras | API oficial, con la autenticación y el flujo de ticket que ya existen (041). Lista justo los comprobantes **que SUNAT no metió en la propuesta**, con filtros por tipo, fecha y monto [V] | El manual dice «solo aplicable para CP excluidos del **periodo vigente**» [V]: ¿sirve para periodos pasados? No se sabe si una boleta que nunca llegó a SUNAT (resumen diario no enviado) aparece aquí [I]: en ese caso **ninguna** fuente de SUNAT la conoce |
| B. Playwright en SOL «Consulta de comprobantes de pago» (emitidos desde SOL y desde el sistema propio) | Coincide con el diseño de 035 (`fuente: portal \| sistema_propio`, 01 §8) | Probablemente uno por uno o con listados acotados [I]. Frágil, lento para periodos grandes. 035 ya anota «no está confirmado que SOL liste boletas una por una» |
| C. Consulta Integrada de CPE | Oficial, JSON [V] | Valida **uno** por uno y exige fecha y monto [V]: no puede descubrir un comprobante que no se conoce. Sirve, como mucho, para confirmar un hueco de correlatividad si el contador da fecha y monto |
| D. Plataforma de Confirmación (`comprobantesext`) | API oficial y paginada [V] | Solo facturas y RHE en estados de conformidad (pendiente, disconforme…), rangos de 15 días y sin montos [V]. **Tiene operaciones de escritura** (envío masivo de conformidad/disconformidad) [V]. No sirve y conviene no acercarse |
| E. OSE/PSE del cliente | Fuente completa para lo que emite con ese proveedor | Una integración distinta por proveedor [I]. Fuera del alcance de un SaaS genérico |

**Recomendación:** **antes de la spec**, sumar 5.19 y 5.20 (`codTipoResumen=3`) a `tools/sire-postman/` y que el usuario los pruebe en un periodo vigente y uno pasado. Son solo lectura: generan un ticket de descarga, como 5.18.
- **Si 5.19 sirve:** `SolEmitidos` se implementa sobre el SIRE (no necesita navegador). El nombre del puerto queda, pero el adaptador real sale con `SIRE_CLIENT=http`. Además, la tarjeta de 035 debe aclarar que la fuente es «comprobantes no incluidos del SIRE», no «SOL».
- **Si no sirve:** B, después de la base SOL.

**Qué necesita del usuario:** correr Postman (5.19 y 5.20) con un RUC que tenga algún «no incluido» conocido, y decidir P-6.

**Riesgos:**
- Confundir «no incluido» (SUNAT lo tiene y lo excluyó) con «no informado» (SUNAT no lo tiene).
- Periodo vigente frente a pasado.

**Borrador de alcance (spec «Emitidos real»):**
- Adaptador sobre 5.19 (o B).
- Mapeo de las columnas reales por encabezado (como 041).
- `estado` y `fuente` deducidos o `null`.
- Contrato manual.

**Nivel B** (como 035): no escribe montos; agregar sigue pasando por el formulario de 013.

### 3.5 `XmlProvider.obtener` (specs 016 y 034)
**Necesita:** el XML UBL 2.1 de un comprobante (emisor, tipo, serie, número). En compras el cliente es **receptor**; en ventas, **emisor**.

| Opción | Pros | Contras |
|---|---|---|
| A. API oficial de descarga de XML | — | **No existe** en la lista oficial. Los servicios de consulta son `billValidService` (validez) y `billConsultService` (CDR y estado de envío) [V]. `getStatusCdr` devuelve el **CDR**, no el XML de la factura, y solo al emisor [B] |
| B. Playwright en SOL «Consulta de comprobantes de pago electrónico» | Cubre compras y ventas con la clave del cliente [I]. 01 §8 ya prevé dos rutas según la serie (E portal / F sistema propio) | Uno por uno (cientos por periodo y cliente) [I]. Frágil y con posible captcha. Lento: compite con el buzón por la cuota de navegador |
| C. Portal del emisor u OSE/PSE (obligación de poner el CPE a disposición del adquirente) | Es la vía legal prevista [B] | Hay un portal distinto por emisor y sin API [I]. No es automatizable de forma general |
| D. Correo del cliente o del estudio (IMAP / Gmail API, adjuntos `.xml`) | Barato, sin SOL, y cubre muchas facturas | Cobertura parcial. Exige acceso al buzón de correo (otro secreto y otro consentimiento) [I] |
| E. «Subir XML» (016 y 034, ya hecho) | Ya existe | Manual |
| F. Tercero que haga B | — | No se encontró ninguno documentado [B]. Expone la clave SOL a otra empresa |

**Recomendación:** mantener `XML_PROVIDER=mock` y E, como dice CLAUDE.md («la fuente real la entrega el equipo después»). Si el equipo no trae otra fuente, la primera candidata es **B**, en una spec después del buzón y con **cuota y prioridad propias**: primero las filas con hallazgos (016 ya lo ordena así). D queda como idea de producto aparte.

**Qué necesita del usuario:** decidir la fuente (P-7). Para B: perfil del usuario secundario con consulta de CPE, y un comprobante recibido y uno emitido para el contrato.

**Riesgos:**
- Un XML ajeno o equivocado: 016 ya valida la identidad.
- Volumen y tiempo por comprobante.
- Captcha.

**Borrador de alcance (spec «XML real»):**
- `XML_PROVIDER=sol`.
- Descarga por identidad, que exige que la credencial SOL esté disponible en `xml.obtener` (hoy es `credencial: null`, 016 P-7: cambia el catálogo de 008).
- Topes de tamaño y parser de 016 sin cambios.
- `origen` según serie.

**Nivel A** (como 016: parser y credenciales).

## 4. Prueba en modo solo lectura
| Puerto | ¿Se puede probar sin efecto? | Cómo |
|---|---|---|
| `ConsultaRuc` | Sí | Datos públicos. CI con un padrón sintético; contrato con la descarga real |
| `SolAuth` | Sí | Login y logout. Riesgo: intentos fallidos, así que el contrato no prueba nunca una clave mala con un RUC real |
| `listarMensajes` | Sí, si listar no marca | Contrato: listar dos veces y comparar `leidoEnSunat` |
| `obtenerMensaje` | Solo sobre mensajes **ya leídos** | El contrato filtra `leidoEnSunat=true` y falla si no hay ninguno, sin abrir otro |
| `obtenerDeclaraciones621` | Sí | Solo consultas |
| `SolEmitidos` (5.19) | Sí | Exportar o descargar genera un ticket, igual que 041 |
| `XmlProvider` (B) | Sí [I] | Ver o descargar un comprobante no cambia su estado [I]. Confirmarlo en el *spike* |

Todas las pruebas de contrato siguen el patrón de `sire.contrato.spec.ts`:
- apagadas por defecto y fuera de CI;
- variables `*_CONTRATO=1`;
- la corre el usuario en su máquina;
- solo imprime formas, nunca valores;
- nunca se guardan respuestas en el repo.

## 5. Orden sugerido de las specs
1. **Postman del SIRE** (herramienta, no spec): las lecturas de §2.6 ya están en la carpeta «Investigación» de `tools/sire-postman/sire.postman_collection.json` (I-1 a I-6; instrucciones en su README). Son 5.19 y 5.20 (emitidos), 5.23/5.41 con `tipoReporte` 1 y 2 y 5.14 solo GET (prorrata), y 5.57 con un proveedor conocido (CIIU). El usuario las corre una tarde y anota solo formas. Esto **decide los caminos** de los pasos 2, 5 y 6.
2. **RUC real (padrón reducido + CIIU manual)**: el menor riesgo, y desbloquea 007a y 027 en producción. Nivel B (P-1b). 5.57 se descartó (§2.7).
3. **SOL base + SolAuth real**, precedida de un *spike* de un día (captcha, tiempos, marca de leído). Nivel A. Si el *spike* encuentra un captcha que no se puede resolver de forma legítima, se detienen 4 a 7 y se replantean (P-3).
4. **Buzón SOL real** (023): el mayor valor para el contador (coactivas). Nivel A.
5. **Emitidos real**: sobre el SIRE si el punto 2 resultó, o sobre la base SOL si no. Nivel B.
6. **Prorrata real** (026), en dos partes:
   - **6a «desde el SIRE»**: el reporte de casillas comparado como origen «SIRE», con el coeficiente provisional. No necesita navegador, así que **puede adelantarse antes del paso 3**. Nivel A.
   - **6b «PDT 621 por navegador»**, después del buzón: da lo vigente (rectificatorias y 173). Hasta entonces, lo vigente es manual.
7. **XML real**, solo si el equipo no entrega otra fuente. Nivel A.

Con esto, `verificarGuardaProduccion` deja de exigir `PERMITIR_ADAPTADORES_MOCK=1` cuando estén listos `RUC_CLIENT` (1), `SOL_PORTAL` (3 a 6) y `XML_PROVIDER` (7). Mientras falte XML, producción puede arrancar con `XML_PROVIDER=mock` y el permiso explícito, o se agrega un modo `XML_PROVIDER=ninguno` que solo permita subir XML (P-8).

## 6. Preguntas para decidir
Respuestas del 2026-12-05 sobre P-2, P-3, P-4, P-5, P-9 y P-10 (todas con la recomendación): `spike-sol-resultados.md`.

- **P-1 · CIIU:** (a) pagar un proveedor tercero detrás de `ProveedorCiiu`; (b) CIIU del proveedor por SIRE 5.57 y CIIU del cliente ingresado por el contador; (c) scraping propio de e-consultaruc (no recomendado: Cloudflare). **5.57 se probó y no devuelve datos (§2.7), así que (b) queda en: CIIU del cliente y de los proveedores ingresado por el contador.** [Recomendación: manual al inicio, con el puerto `ProveedorCiiu` listo para enchufar (a) si el volumen de proveedores lo hace inviable.]
  - **Decisión del usuario (2026-12-06): CIIU manual al inicio** (cliente y proveedores), con el puerto `ProveedorCiiu` preparado para un tercero si el volumen lo exige. La spec de RUC queda en padrón reducido + CIIU manual, nivel B.
  - **P-1b · Nivel de la spec RUC:** ¿B o A? [B: no hay datos de estudios, y la API key solo existe si se elige (a).]
- **P-2 · Acceso a SOL:** ¿clave del titular o usuario secundario por cliente? ¿Mandato escrito del cliente como requisito para activar SOL? [Usuario secundario con perfil mínimo y mandato: reduce el impacto si se filtra y aclara la responsabilidad (RS 109-2000 art. 6).] Recomiendo una consulta legal antes de producción.
- **P-3 · Captcha:** si SOL presenta captcha o desafío anti-bot, ¿se acepta un servicio de resolución de captchas? [No: es eludir un control de SUNAT. Se replantea con SUNAT o se vuelve a la carga manual.]
- **P-4 · Infraestructura:** Chromium en el worker sube la imagen (~300–400 MB) y la memoria (~150–300 MB por contexto [I]). ¿Un worker `sol` separado de la cola SIRE y XML? [Sí: se escala aparte y su fallo no frena el SIRE.]
- **P-5 · Buzón:** ¿se acepta que «Abrir» marque como leído en SUNAT, una vez auditado (023 P-1)? Ya está decidido. Lo nuevo: como el plazo corre desde el depósito [V], ¿se mantiene igual? [Sí, sin cambios.]
- **P-6 · Emitidos:** si 5.19 del SIRE funciona, ¿se acepta que el «Cruce con SOL» use el SIRE como fuente (y que el texto de la tarjeta lo diga)? [Sí.]
- **P-7 · XML:** ¿quién entrega la fuente real (CLAUDE.md)? ¿Esperamos al equipo, o se investiga B en el *spike* de SOL? [Medirlo en el *spike* sin comprometer spec.]
- **P-8 · Producción sin XML real:** ¿`XML_PROVIDER=ninguno` (solo subir) o mock con permiso? [`ninguno`: el mock fabrica XML sintéticos y en producción no debe haber datos inventados.]
- **P-9 · Confirmación con SUNAT:** ¿alguien del estudio puede preguntar a la mesa de ayuda (o a CCPL/gremio) si existe API para buzón o declaraciones en el plan de SUNAT 2027? [Sí: si existiera, ahorraría las specs 3 a 6.]
- **P-11 · Prorrata desde el SIRE:** las casillas comparadas coinciden con la DDJJ **original**, pero no con una sustitutoria, y no traen la 173. ¿Se acepta como origen **«SIRE»** de 026 (coeficiente provisional, con aviso de revisar los meses rectificados), con lo vigente manual hasta 6b? [Sí. **No** como «declarado»: mostraría una declaración que ya no está vigente.]
  - **Decisión del usuario (2026-12-06): sí.** El reporte comparado entra como origen «SIRE»: coeficiente provisional y aviso de rectificatorias. Lo vigente (rectificatorias y 173) es manual hasta 6b «PDT 621 por navegador».
- **P-12 · 5.14 con `PUT`:** ~~si SUNAT solo acepta `PUT`…~~ **Resuelta:** acepta GET (§2.7). No se usa `PUT`. 5.14 queda fuera de la prorrata mientras no aparezca un caso con datos.
- **P-10 · RUC de prueba:** ¿con qué RUC y usuario secundario se corren los contratos de SOL? [El propio del usuario, como en 041 P-7.]

## 7. Lo que no se pudo verificar (para el *spike* o los contratos)
- Si el login de SOL (`e-menu`, `api-seguridad`) tiene captcha o Cloudflare, y cuánto tarda.
- Si listar el buzón marca algo como leído. El HTML y la paginación del buzón.
- ~~El formato de las casillas declaradas~~: resuelto con el reporte comparado (§2.7). Quedan dos dudas: qué trae para un mes con rectificatoria y para uno sin declaración.
- ~~Cuánto tarda un ticket de 5.37~~: con excluidos termina en segundos; sin excluidos se queda en `01` indefinidamente (§2.7).
- El formato con datos de 5.19/5.20 (no incluidos). El de 5.37 ya se vio (§2.7).
- Por qué la estadística del SIRE (5.54/5.56/5.57) sale vacía para una empresa con compras registradas: ¿solo funciona para algunos contribuyentes, o depende de cómo se generó el registro?
- Si 5.19 del SIRE incluye boletas de resúmenes diarios y periodos pasados.
- Si la «Consulta de comprobantes» de SOL permite al receptor descargar el XML y si lista o solo busca uno por uno.
- Los términos de uso de la pantalla de login de SOL.
- Precios y cupos de los proveedores de RUC.
- El `codProceso` que acepta Ventas 5.27 (RVIE por periodo) y el formato con datos de los reportes de inconsistencias (§2.8).
- Si el ticket de la subida TUS llega en el cuerpo del último `PATCH`, como hace el cliente Java de ejemplo (§2.8): se confirma en el piloto de 032.

## 8. Fuentes
**Abiertas [V]** (2026-11-30):
- Manual «Consulta Integrada de Comprobante de Pago por Servicio Web» v2.0: https://cpe.sunat.gob.pe/sites/default/files/inline-files/Manual-de-Consulta-Integrada-de-Comprobante-de-Pago-por-ServicioWEB_v2_0.pdf
- Manual de Servicios Web API SIRE Ventas v32 (§5.1 scope, §5.19, §5.20, §5.23): https://cpe.sunat.gob.pe/sites/default/files/2026-10/Manual%20de%20servicios%20Web%20Api%20-%20SIRE_Ventas%20v32.pdf
- Manual de servicios web, Plataforma de Confirmación del RHE y de la FE: https://cpe.sunat.gob.pe/sites/default/files/inline-files/Manual_Servicios_Confirmacion_13012022%20%281%29.docx
- Servicios WEB disponibles: https://cpe.sunat.gob.pe/sites/default/files/2026-05/Descarga%20aqu%C3%AD%20los%20Servicios%20WEB%20Disponibles%20-%20Incluye%20DDJJ%20de%20Boletos%20a%C3%A9reos.pdf
- Padrón reducido (página, cabeceras y encabezado del TXT): https://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html y https://www.sunat.gob.pe/descargaPRR/padron_reducido_ruc.zip
- Notificaciones electrónicas (efecto desde el depósito): https://orientacion.sunat.gob.pe/6620-09-notificaciones-electronicas-empresas
- Usuarios secundarios de la Clave SOL: https://orientacion.sunat.gob.pe/07-creacion-de-usuario-secundarios-de-la-clave-sol
- Reporte de declaraciones y pagos (Consulta general, tramos de 6 meses, PDF): https://orientacion.sunat.gob.pe/sites/default/files/inline-files/reporte_declaraciones_pago.pdf
- RS 109-2000/SUNAT (art. 6): https://www.sunat.gob.pe/legislacion/superin/2000/109.htm
- Consulta RUC (respuesta 403 con desafío de Cloudflare): https://e-consultaruc.sunat.gob.pe/cl-ti-itmrconsruc/FrameCriterioBusquedaWeb.jsp

**Manuales entregados por el usuario [V]** (PDF locales, no se suben al repo): *Manual de servicios Web API – SIRE Compras v28.0* (§5.13, 5.14, 5.37, 5.41, 5.57) y *Manual del servicio API del Registro de Ventas e Información Electrónica v30* (§5.19, 5.20, 5.23 y anexo V de casillas). Versiones anteriores, usadas solo de contraste en §2.8: *SIRE Compras v22*, *SIRE Ventas v25* y *Consulta Integrada de CPE v2.0.1*.

**Solo buscador o terceros [B]** (confirmar antes de la spec):
- Manual de servicios GRE (token `clientessol`, `grant_type=password`): https://cpe.sunat.gob.pe/sites/default/files/inline-files/Manual_Servicios_GRE%20(1).pdf
- Servicio web de consultas: https://orientacion.sunat.gob.pe/06-servicio-web-de-consultas
- Padrón reducido (base legal y contenido): https://orientacion.sunat.gob.pe/padron-reducido-del-ruc-para-descarga
- Consulta de validez (masiva de hasta 100): https://www.gob.pe/7311-consultar-la-validez-de-un-comprobante-de-pago
- `getStatusCdr` (ejemplos de terceros): https://www.rubydoc.info/gems/sunat_invoice/0.2.0/SunatInvoice/ConsultClient
- Padrón: tamaño y columnas según terceros: https://github.com/jorgechavez6816/sunat_padron_ruc · https://gist.github.com/giansalex/7f98a378265902672324469ccbc67b46
- Proveedores de RUC: https://decolecta.gitbook.io/docs · https://gist.github.com/erajuan/1d43b275290ee3962a8a2f07e80f48c3 · https://docs.factiliza.com/api-consulta/endpoint/ruc-representante
- Acceso a notificaciones por SOL: https://www.gob.pe/7880-acceder-a-notificaciones-electronicas-de-sunat-a-traves-de-sol
