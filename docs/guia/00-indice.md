# Guía de uso de ContApp

Esta guía explica **qué hace ContApp, para qué sirve cada pantalla y cómo usarla paso a paso**. Está escrita para quien va a trabajar con el sistema: el dueño del estudio, el contador y su equipo. No necesitas saber programar, salvo para el módulo 01, que explica cómo levantar el sistema en tu computadora para probarlo.

Si quieres entender **cómo está construido** por dentro (PostgreSQL, colas, cifrado), eso está en el [curso técnico](../curso/00-indice.md).

## Antes de empezar: lee esto

> **Esta guía está al día con `main` (diciembre de 2026).** Refleja el diseño verde petróleo (spec 038) y las funciones nuevas: el archivo de reemplazo en el **formato oficial de SUNAT**, validado en el PVSIRE ([10](10-generar-archivo.md)), con los «Datos para SUNAT» de cada comprobante ([07](07-ventas.md) y [08](08-compras.md)); **importar el TXT o ZIP real del SIRE** en ventas y compras ([07](07-ventas.md) y [08](08-compras.md)); prorrata del IGV ([15](15-prorrata-igv.md)), gastos no deducibles ([16](16-gastos-no-deducibles.md)), verificación en dos pasos ([17](17-seguridad-de-tu-cuenta.md)), catálogo de proveedores ([18](18-catalogo-de-proveedores.md)), SIRE real y SOL real ([19](19-sire-real.md)), **enviar el archivo a SUNAT** y seguir su ticket ([20](20-enviar-a-sunat.md)), buzón SOL real con número de documento filtrable ([14](14-buzones-sol.md)), qué hacer con una credencial ilegible ([06](06-credenciales-y-trabajos.md)), roles propios ([03](03-equipo-roles-asignaciones.md)), eliminar un cliente ([05](05-clientes.md)), cruce de ventas con SOL y lupa de ventas ([07](07-ventas.md)), corregir montos de ventas y poner en 0.00 las anuladas ([07](07-ventas.md)) y consulta de auditoría y avisos por correo ([11](11-auditoria-y-notificaciones.md)).

> **ContApp ya se conecta de verdad con SUNAT en tres puntos, todos apagados por defecto.**
> - Lee del SIRE real con `SIRE_CLIENT=http`: propuestas de compras y ventas y registro presentado ([módulo 19](19-sire-real.md)).
> - Entra a SOL con `SOL_PORTAL=playwright`: verifica la clave SOL y lee el buzón sin marcar mensajes como leídos ([06](06-credenciales-y-trabajos.md), [14](14-buzones-sol.md)).
> - **Envía el archivo de reemplazo a SUNAT** y sigue su ticket ([módulo 20](20-enviar-a-sunat.md)). Para enviar hace falta encender `SIRE_ESCRITURA` y la bandera del estudio. El envío reemplaza lo que SUNAT tiene y no se puede deshacer.
>
> La consulta RUC, los XML de los comprobantes, los emitidos de SOL y las declaraciones del PDT 621 **siguen simulados**.

> **No ingreses claves SOL ni credenciales SIRE reales en tu entorno de prueba.** En modo desarrollo las credenciales se cifran con una llave de pruebas cuya parte privada está guardada en el propio repositorio (`packages/crypto/fixtures/mock-kek/`). Quien tenga acceso al repositorio podría descifrarlas. Usa siempre los datos de prueba que trae el proyecto y una clave inventada, como `CLAVEPRUEBA1`. Las credenciales reales se podrán usar cuando existan la configuración de producción y la conexión real con SUNAT. Para usar el SIRE real sin ese riesgo, sigue el [módulo 19](19-sire-real.md), que explica cómo cambiar a una llave propia.

> **Los usuarios de prueba con rol Dueño o Administrador deben activar la verificación en dos pasos** la primera vez que entran: necesitas una app autenticadora en el celular ([módulo 17](17-seguridad-de-tu-cuenta.md)).

Para probar, el proyecto trae un **contribuyente de prueba** (RUC `20700000002`, «PRUEBA CONTRIBUYENTE S.A.C.») con propuestas de compras y de ventas del periodo **octubre de 2026 (`202610`)**. Esos datos están pensados para mostrar cada función: una compra con el ISC mal ubicado (caso San Juan), una compra mixta con el IGV mal calculado, una boleta faltante (la 291), ventas en dólares y una nota de crédito. Todos los módulos los usan en su sección «Pruébalo».

## Qué hace ContApp

ContApp ayuda a un estudio contable a **revisar y corregir los registros de compras y ventas del SIRE de todos sus clientes antes de presentarlos**, sin hacerlo fila por fila en Excel:

1. **Descarga la propuesta** de SUNAT (compras RCE y ventas RVIE) de cada cliente.
2. **Detecta errores** con reglas de contador: IGV que no corresponde a ninguna tasa vigente, ISC registrado como base gravada, compras mixtas, redondeos, proveedores nuevos y posibles gastos personales.
3. **Sugiere la corrección** y te deja aplicarla con un clic, o editar a mano en una grilla tipo Excel con el cuadre en vivo. Si se lo pides, **recuerda cómo clasificaste a cada proveedor** y clasifica solas sus compras de los meses siguientes. Con un cliente nuevo, **importa su historial** del SIRE y te propone una regla por proveedor; con un cliente de la selva que vende exonerado, sugiere DNG desde el primer mes.
4. **Compara con el XML** del comprobante (la «lupa», en compras y en ventas) para confirmar qué dice la factura real.
5. **Revisa la correlatividad** de las ventas (boletas o facturas que faltan) y **cruza las ventas con lo emitido en SOL** para encontrar lo que el SIRE no trajo.
6. **Marca posibles gastos no deducibles** con un puntaje y **calcula la prorrata del IGV** y el IGV estimado del mes.
7. **Genera el archivo de reemplazo** en el formato oficial de SUNAT (TXT dentro de un ZIP) solo si todo está correcto, y guarda cada versión con su huella para descargarla después.
8. **Revisa los buzones SOL** de tus clientes, te avisa al momento de una coactiva, una resolución o un requerimiento, y junta todos los mensajes en una bandeja donde tu equipo marca lo ya atendido.
9. Todo con **varios usuarios, roles y permisos** (también roles propios), **verificación en dos pasos**, un **registro de auditoría** con filtros, y **notificaciones** dentro del sistema y por correo.

## Mapa de módulos

| # | Módulo | En una línea |
|---|---|---|
| 00 | [Índice](00-indice.md) | Este archivo: qué es ContApp, avisos importantes y cómo usar la guía. |
| 01 | [Preparar tu entorno de prueba](01-preparar-entorno.md) | Instalar, arrancar ContApp en tu computadora, usuarios y datos de prueba, y dónde ver los correos. |
| 02 | [Entrar a ContApp](02-entrar-a-contapp.md) | Registrar un estudio, iniciar sesión, recuperar la contraseña, cambiar de estudio y cerrar sesión. |
| 03 | [Tu equipo: usuarios, roles y asignaciones](03-equipo-roles-asignaciones.md) | Invitar usuarios, qué puede hacer cada rol y cómo asignar clientes a un responsable. |
| 04 | [Planes y límites](04-planes-y-limites.md) | Cuántos RUC y usuarios permite tu plan, qué pasa al llegar al límite y la consola del super-admin. |
| 05 | [Clientes](05-clientes.md) | Crear un cliente por RUC, su perfil fiscal, archivarlo y cargar muchos clientes desde Excel o CSV. |
| 06 | [Credenciales y trabajos](06-credenciales-y-trabajos.md) | Guardar las credenciales SOL y SIRE, verificarlas y seguir los trabajos en la cola en tiempo real. |
| 07 | [Ventas (RVIE)](07-ventas.md) | Descargar o importar las ventas del periodo, revisar el resumen y la correlatividad, justificar faltantes y corregir montos. |
| 08 | [Compras (RCE)](08-compras.md) | La grilla de compras: corregir, clasificar, aplicar sugerencias, excluir, agregar, deshacer y exportar. |
| 09 | [La lupa y el XML](09-lupa-y-xml.md) | Ver el comprobante con su XML, comparar con el SIRE, subir un XML a mano y agregar una compra desde el XML. |
| 10 | [Generar el archivo SIRE](10-generar-archivo.md) | Prevalidar el periodo, completar los datos para SUNAT, ver el resumen de cambios, generar el ZIP en el formato oficial y descargar sus versiones. |
| 11 | [Auditoría y notificaciones](11-auditoria-y-notificaciones.md) | Quién hizo qué y cuándo, y los avisos que te llegan dentro de ContApp. |
| 12 | [Un mes de trabajo de punta a punta](12-un-mes-de-punta-a-punta.md) | El cierre de un periodo completo con todos los módulos, lo que aún no hace y cómo resolver problemas comunes. |
| 13 | [Reglas aprendidas](13-reglas-aprendidas.md) | Recordar la clasificación de un proveedor, compras «Según historial», importar el historial de un cliente nuevo, modo estándar (R-STD) y reglas del motor. |
| 14 | [Buzones SOL](14-buzones-sol.md) | Revisión automática y «Revisar buzón ahora», mensajes críticos, abrir un mensaje y sus adjuntos, la bandeja «Buzones» y marcar como atendido. |
| 15 | [Prorrata del IGV](15-prorrata-igv.md) | Obtener las declaraciones del PDT 621, calcular el coeficiente de prorrata, ingresar meses a mano y ver el IGV estimado del mes. |
| 16 | [Gastos no deducibles](16-gastos-no-deducibles.md) | El chip «Posible gasto no deducible», sus señales y su puntaje, y cómo ajustar palabras, umbral y categorías permitidas. |
| 17 | [Seguridad de tu cuenta](17-seguridad-de-tu-cuenta.md) | Verificación en dos pasos con app autenticadora, códigos de recuperación y sesiones abiertas. |
| 18 | [Catálogo de proveedores](18-catalogo-de-proveedores.md) | Marcas del catálogo de ContApp, la regla R-ICB de bolsas plásticas y la consola del super-admin. |
| 19 | [Conectar con el SIRE real](19-sire-real.md) | Activar la descarga real del SIRE y la entrada real a SOL, las credenciales que piden y cómo hacerlo sin exponer claves. |
| 20 | [Enviar a SUNAT](20-enviar-a-sunat.md) | Enviar el archivo de reemplazo con doble confirmación, seguir el ticket, «Envío incierto» y «Verificar en SUNAT», reenviar, aceptar la propuesta y registrar el preliminar. |
| 21 | [Desplegar en el VPS](21-desplegar-en-vps.md) | Subir la v0.1 a un VPS compartido con Docker Compose, WinSCP y PuTTY, sin tocar el otro sistema; correo de prueba, respaldos y actualizaciones. |

## Orden recomendado

```text
01 → 02 → 17 → 05 → 06 → 07 → 08 → 09 → 10 → 12 → 13
                    ↘ 03 → 04 → 18      ↘ 11    ↘ 15 → 16
                        ↘ 14                ↘ 19 → 20
```

- **Para probar rápido (1 hora):** 01, 02, 17, 05, 08 y 10. Con eso levantas el sistema, creas un cliente, corriges sus compras y generas el archivo.
- **Si vas a trabajar con un equipo:** agrega 03 (roles) y 11 (auditoría).
- **Para ver el ciclo completo:** termina con el 12.
- **Cuando ya clasifiques compras cada mes:** lee el 13 para que ContApp recuerde la clasificación de cada proveedor, o la aprenda del historial de un cliente nuevo.
- **Para vigilar las notificaciones de SUNAT:** lee el 14 en cuanto guardes las claves SOL de tus clientes (módulo 06).
- **Para el cierre tributario del mes:** el 15 (prorrata e IGV estimado) y el 16 (gastos no deducibles).
- **Para trabajar con datos reales de SUNAT:** el 19, después del 06.
- **Para enviar el archivo a SUNAT:** el 20, después del 10 y del 19. Hazlo primero en un piloto supervisado.

## Cómo está escrito cada módulo

| Sección | Para qué |
|---|---|
| **Para qué sirve** | La función explicada como contador: qué problema resuelve y en qué momento del mes se usa. |
| **Quién puede usarlo** | Qué rol o permiso hace falta. Si no ves un botón, casi siempre es por esto. |
| **Paso a paso** | Cada tarea con los pasos exactos y el resultado que debes ver. Los nombres de botones van entre comillas: «Generar». |
| **Qué ves en pantalla** | Columnas, estados y avisos, y qué significa cada uno. |
| **Reglas y límites** | Lo que el sistema no te deja hacer, por qué, y qué mensaje verás. |
| **Pruébalo** | Un recorrido con los datos de prueba, con los resultados esperados. |
| **Problemas frecuentes** | Síntoma, causa y solución. |
| **Comprueba lo aprendido** | Ejercicios prácticos con solución escondida. |

## Glosario de la pantalla

| Término | Qué significa en ContApp |
|---|---|
| **Estudio** | Tu estudio contable dentro de ContApp. Sus datos nunca se ven desde otro estudio. Un usuario puede pertenecer a varios. |
| **Cliente** | Un contribuyente (RUC) que tu estudio atiende. |
| **Responsable / colaborador** | Usuarios asignados a un cliente. Cada cliente tiene un responsable; los colaboradores ayudan. |
| **Propuesta** | Lo que SUNAT propone como registro de compras o de ventas de un periodo. ContApp la guarda tal como llegó y nunca la modifica. |
| **Periodo** | Un mes, escrito `AAAAMM` (por ejemplo `202610` es octubre de 2026). |
| **Estado del periodo** | `abierto` (se puede editar), `revisado` (solo quien aprueba puede cambiar algo) o `generado` (ya tiene archivo; para cambiarlo hay que reabrir). |
| **Sugerencia** | Corrección que propone una regla (por ejemplo, mover un monto de base gravada a ISC). Tú decides si la aplicas. |
| **Excluir** | Sacar una fila del archivo que se va a generar, con un motivo. No se borra: se puede restaurar. |
| **Lupa** | Ventana con el detalle de un comprobante y su XML. |
| **Regla aprendida** | El destino (DG, DGNG o DNG) que ContApp recuerda para un proveedor de un cliente. Las compras que llegan después se marcan «Según historial». |
| **Candidata** | Regla que ContApp propone al importar el historial de un cliente, con su frecuencia. No se aplica hasta que la activas. |
| **Modo estándar (R-STD)** | Sugerencia de DNG en las compras de clientes de la Amazonía con ventas exoneradas y sin ventas mixtas. |
| **Buzón SOL** | El buzón electrónico de SUNAT de cada cliente. ContApp lo revisa sin marcar nada como leído. |
| **Mensaje crítico** | Coactiva, resolución de determinación, resolución de multa o requerimiento de fiscalización. Sale en rojo y avisa en la campana. |
| **Atendido** | Marca interna del estudio sobre un mensaje del buzón, con comentario. No cambia nada en SUNAT. |
| **Histórico** | Mensaje de más de 30 días que llegó en la primera revisión del buzón de un cliente. No cuenta como nuevo. |
| **Datos para SUNAT** | Datos de una compra o venta que no son montos y que el formato oficial del archivo pide: fecha de vencimiento o pago, año de la DAM, documento modificado, nombre del cliente (ventas) y CAR (compras). Se editan con «Editar datos para SUNAT» ([07](07-ventas.md), [08](08-compras.md)). |
| **Previo** | La revisión del periodo antes de generar: errores que bloquean, avisos y resumen de cambios. |
| **Trabajo** | Una tarea que corre en segundo plano (descargar, verificar credenciales, consultar RUC, generar, revisar un buzón, importar un historial). Se sigue en «Trabajos». |
| **Versión del archivo** | Cada archivo generado queda guardado con número, fecha, autor y huella SHA-256. |
| **Prorrata** | Porcentaje que dice cuánto del IGV de las compras DGNG puedes usar como crédito. ContApp lo calcula con las declaraciones del PDT 621 de los últimos 12 meses. |
| **Posible gasto no deducible** | Marca que ContApp pone a una compra cuando suma suficientes puntos por señales (palabra de consumo personal, rubro del proveedor, feriado…). Es un indicio, no una decisión. |
| **Verificación en dos pasos** | Segundo paso del inicio de sesión: un código de 6 dígitos de tu app autenticadora. Es obligatoria para Dueños y Administradores. |
| **Rol propio** | Rol que crea tu estudio eligiendo sus permisos, además de los cinco roles de sistema. |
| **Catálogo de proveedores** | Lista de proveedores que mantiene ContApp con su «error típico» (por ejemplo, emisor de ISC o de ICBPER). Sus marcas ayudan a las reglas R-ISC y R-ICB. |
| **Eliminación programada** | Estado de un cliente archivado cuyo borrado definitivo ya se pidió. Tienes 7 días para cancelarlo. |

## Ejercicios de calentamiento

1. ¿Por qué no debes probar ContApp hoy con las claves SOL reales de un cliente? Da las dos razones.
2. ¿Qué RUC y qué periodo usarás para probar?
3. Si solo tienes una hora, ¿qué módulos lees?

<details>
<summary>Soluciones</summary>

1. Porque (a) el sistema todavía no se conecta con SUNAT, así que no verías sus datos reales, y (b) en modo desarrollo la clave quedaría cifrada con una llave de pruebas cuya parte privada está en el repositorio.
2. El contribuyente de prueba `20700000002` y el periodo `202610` (octubre de 2026).
3. 01, 02, 05, 08 y 10.

</details>
