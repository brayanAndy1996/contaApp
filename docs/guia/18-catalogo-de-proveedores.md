# 18 · Catálogo de proveedores y bolsas plásticas (ICBPER)

> Anterior: [17 · Seguridad de tu cuenta](17-seguridad-de-tu-cuenta.md) · Siguiente: [19 · SIRE real](19-sire-real.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder entender qué marcas del catálogo de ContApp influyen en tus compras, reconocer y aceptar un aviso de la regla R-ICB (ICBPER en la columna equivocada), apagar la regla o el aporte anónimo de tu estudio, y, si eres el super-admin de ContApp, mantener el catálogo desde `/admin/catalogo`.

## Para qué sirve

Hay proveedores que casi siempre traen un impuesto especial: el ISC (impuesto selectivo al consumo) en bebidas y combustibles, o el ICBPER (impuesto al consumo de bolsas de plástico) en supermercados y tiendas. El SIRE a veces los registra mal: el monto cae en la base gravada, en «Otros» o en «No gravado», y no en la columna ISC o ICBPER.

Un contador experimentado lo nota al ver el nombre del proveedor. ContApp guarda esa experiencia en un **catálogo de proveedores**:

- **Marcas.** Cada proveedor del catálogo puede estar marcado como «Emisor de ISC» o «Emisor de ICBPER». Lo mantiene ContApp, no tu estudio.
- **Regla R-ISC mejorada.** Cuando una compra es de un proveedor marcado ISC, R-ISC te avisa aunque el SIRE no deje pistas claras ([módulo 08](08-compras.md)).
- **Regla nueva R-ICB.** Detecta el ICBPER que el XML de la factura trae y la fila del SIRE puso en otra columna. Te sugiere moverlo a «ICBPER».
- **Aporte anónimo.** Cuando aceptas una de esas correcciones, tu estudio ayuda a ContApp a descubrir qué proveedores conviene marcar. Nadie ve tus clientes, tus montos ni quién lo hizo.

Piénsalo como la libreta de proveedores «raros» que se pasan entre sí los contadores de un gremio, pero sin firmar quién aportó cada dato.

## Quién puede usarlo

| Qué | Dueño | Administrador | Contador | Asistente | Lectura | Super-admin |
|---|---|---|---|---|---|---|
| Ver los avisos R-ISC y R-ICB en las compras | Sí | Sí | Sí, de sus clientes | Sí, de sus clientes | Sí, de sus clientes | No ve compras |
| Aceptar la sugerencia de R-ICB | Según tu permiso de editar compras ([módulo 08](08-compras.md)) | Ídem | Ídem | Ídem | No | — |
| Ver «Reglas del motor» | Sí | Sí | Sí | Sí | Sí | — |
| Apagar R-ICB, R-ISC o el aporte | Sí | Sí | No | No | No | — |
| Ver y editar el catálogo | No | No | No | No | No | Sí, en `/admin/catalogo` |

- Apagar reglas y el aporte pide el permiso `reglas.gestionar` **con alcance global**, es decir, Dueño o Administrador. Los demás ven los interruptores deshabilitados con el aviso «Solo un Dueño o Administrador con alcance global puede cambiar las reglas del estudio.».
- **Ningún usuario de un estudio**, ni siquiera el Dueño, puede ver ni cambiar el catálogo. El estudio solo ve su efecto: los avisos.
- El super-admin necesita su segundo factor activo para entrar al catálogo ([módulo 17](17-seguridad-de-tu-cuenta.md)).

## Antes de empezar

- Para ver los avisos en las compras necesitas lo del [módulo 08](08-compras.md): un cliente con compras descargadas y, para R-ICB, el XML de la factura ([módulo 09](09-lupa-y-xml.md)). En el entorno de prueba, `XML_SIMULADO_EN_REGLAS=1` hace que el XML simulado cuente en las reglas.
- Para el aporte, la regla se mide por proveedores con RUC que empieza en 20. Un proveedor con RUC 10 nunca aporta.
- Para la parte del super-admin, entra con `plataforma@seed.contapp.test` (contraseña de desarrollo `desarrollo-contapp-2026`).

## Paso a paso

### Qué ves como contador

#### Las marcas del catálogo en «Reglas del motor»

1. En el menú, haz clic en «Reglas del motor».
2. Busca las filas R-ISC y R-ICB.

**Resultado esperado:** cada una muestra una línea pequeña: «Marcas del catálogo de ContApp». Es el recordatorio de que esa regla también mira las marcas del catálogo, además de los montos de la fila. La descripción de R-ICB dice: «Detecta el impuesto a las bolsas plásticas (ICBPER) que el XML trae y el SIRE puso en otra columna.».



#### La regla R-ICB en una compra

R-ICB compara el ICBPER del XML con el de la fila.

1. Abre «Compras» de un cliente y busca una fila con «⚠ Con alerta: R-ICB». En la columna «Con alerta» verás su nombre, «ICBPER en otro monto».
2. Lee la explicación. Hay tres casos:
   - «El XML indica ICBPER 1.50 que no está en su columna». Hay un monto que cabe en una sola columna (otros, no gravado o la base de un destino) y se puede mover.
   - «El ICBPER del XML difiere del de la fila y no cabe en una sola columna: revisar». Hay diferencia, pero ninguna columna tiene un monto que la respalde. No hay sugerencia que aceptar: corrige a mano.
   - «Proveedor emisor de ICBPER sin ICBPER en la fila: revisar con el XML». El proveedor está marcado como emisor de ICBPER en el catálogo, la fila tiene ICBPER 0 y no hay XML para comprobar. Es un aviso, sin sugerencia.
3. Para aplicar el primer caso, usa «Acciones» → «Aceptar sugerencias» → «Aceptar» ([módulo 08](08-compras.md)).

**Resultado esperado:** «Sugerencia aceptada.». El monto sale de la columna de origen y entra en «ICBPER». El total de la compra no cambia. El aviso no vuelve a aparecer.

Cosas que R-ICB **no** hace:

- No dispara sin XML que respalde la fila, salvo el aviso del proveedor marcado.
- No dispara con un XML simulado distinto de lo que la regla acepta, ni con monedas mezcladas, ni en compras originales sin diferencia.
- No mueve nunca el mismo monto dos veces: si R-ISC ya sacó esa base, R-ICB no la vuelve a tocar.
- No existe para ventas: solo compras.
- Una nota de crédito (monto negativo) se trata con el signo correcto.

Cuando el monto se mueve no pide confirmación: es exacto, porque sale del XML.

#### Una marca de ISC en R-ISC

Con un proveedor marcado «Emisor de ISC», R-ISC dice «Proveedor emisor de ISC: revisar con el XML» (sin XML) o «Proveedor emisor de ISC: el XML indica ISC <monto>» (con XML). Se acepta igual que antes ([módulo 08](08-compras.md)).

#### Cuándo rige una marca nueva

Una marca nueva o cambiada rige desde la **siguiente** evaluación de las compras (la siguiente descarga o reevaluación). No cambia lo ya guardado. Si aceptas una sugerencia cuya marca ya no está vigente, ContApp no la aplica y te pide «revisar de nuevo».

### Apagar la regla R-ICB en tu estudio

1. Entra como Dueño o Administrador. Haz clic en «Reglas del motor».
2. En la fila R-ICB, apaga el interruptor.

**Resultado esperado:** se oye y se ve «Regla R-ICB desactivada.» y la marca cambia a «Inactiva». Desde la siguiente evaluación ya no aparecen avisos R-ICB en ningún cliente del estudio. Los que ya estaban guardados no se borran solos.

Se apaga igual R-ISC. Para volver, enciende el interruptor: «Regla R-ICB activada.».

### Cómo contribuye tu estudio, de forma anónima

Al final de «Reglas del motor» está el interruptor «Aportar proveedores con RUC 20 al catálogo compartido». Su ayuda dice: «Se aportan los proveedores con RUC 20 y también las correcciones aceptadas de R-ISC y R-ICB. Nunca se comparten montos ni datos de tus clientes.».

Qué pasa con el interruptor encendido:

- Al **aceptar** una sugerencia de R-ISC o de R-ICB que **mueve** un monto (una a una o en lote), de una compra cuyo proveedor tiene RUC 20, ContApp anota una fila: tu estudio, el cliente, el RUC del proveedor, qué regla fue y qué compra. Una compra y una regla cuentan una sola vez, aunque deshagas y aceptes de nuevo.
- La fila **no lleva montos ni el usuario** que aceptó.
- Esa fila no se puede leer desde la aplicación ni desde tu estudio: ni siquiera tú la ves. Solo se usa en una cuenta agregada, de la que hablamos más abajo.

Con el interruptor apagado:

1. No se anota nada nuevo.
2. Lo aportado antes **deja de contar** en el conteo de ContApp (no se borra, pero ya no suma).

**Resultado esperado al cambiarlo:** «Aporte al catálogo compartido activado.» o «Aporte al catálogo compartido desactivado.». El cambio queda en la auditoría como «Cambió el aporte al catálogo compartido» ([módulo 11](11-auditoria-y-notificaciones.md)).

Si [eliminas un cliente](05-clientes.md), también se borran sus confirmaciones. El catálogo ya publicado no cambia.

### Qué hace el super-admin: `/admin/catalogo`

![Pantalla «Catálogo de proveedores» del super-admin, todavía vacía, con el formulario «Agregar proveedor» y la tarjeta «Señales»](web/img/catalogo.png)

Esta parte es solo para el equipo de ContApp.

#### Entrar

1. Entra con el super-admin. Elige «Administración de plataforma» (o abre `/admin`).
2. Haz clic en «Catálogo». Se abre «Catálogo de proveedores» (`/admin/catalogo`), con el enlace «Estudios» para volver.

Si tu cuenta no es de super-admin verás «No tienes permiso para realizar esta acción.», sin formulario ni datos.

#### Buscar un proveedor

1. En «Buscar proveedor», escribe parte del RUC o de la razón social.
2. Haz clic en «Buscar».

**Resultado esperado:** la tabla «Proveedores del catálogo» muestra las coincidencias con «RUC», «Razón social», «Nota», «Marcas» («ISC» o «ICBPER», o «—» si no tiene), «Estado» («Activa» o «Inactiva») y «Acciones». Sin proveedores: «Aún no hay proveedores en el catálogo.».

#### Crear un proveedor

1. En el formulario «Agregar proveedor», escribe el «RUC»: 11 dígitos que empiecen en 20.
2. Opcional: «Razón social» (hasta 200 caracteres).
3. Marca «Emisor de ISC», «Emisor de ICBPER» o ambos.
4. Opcional: «Nota» (hasta 500 caracteres), por ejemplo por qué se marcó.
5. Haz clic en «Agregar proveedor».

**Resultado esperado:** «Proveedor agregado al catálogo.» y la fila nueva en la tabla, «Activa».

Reglas del formulario:

- Solo RUC de empresas (empiezan en 20). Con otro: «El RUC debe tener 11 dígitos y empezar con 20.».
- Razón social demasiado larga o con caracteres no permitidos: «La razón social admite hasta 200 caracteres.».
- Nota demasiado larga: «La nota admite hasta 500 caracteres.».
- RUC repetido: «Ese RUC ya está en el catálogo.».

#### Editar, activar o desactivar

1. En la fila, haz clic en «Editar». El formulario se rellena y su título pasa a «Editar <RUC>». El RUC no se puede cambiar.
2. Cambia razón social, marcas o nota y haz clic en «Guardar cambios» (o «Cancelar»).
3. Para quitar un proveedor sin borrarlo, haz clic en «Desactivar»; para volver, «Activar».

**Resultado esperado:** «Proveedor actualizado.». Un proveedor «Inactiva» no influye en ninguna regla. El catálogo nunca se borra: se desactiva.

Si dos personas editan a la vez, la segunda ve «El proveedor cambió mientras lo editabas. Revisa los datos e inténtalo de nuevo.» y la tabla se recarga con lo vigente.

#### Ver el historial

1. En la fila, haz clic en «Ver historial».
2. Debajo aparece «Historial del proveedor <RUC>», el más reciente primero, con «Fecha» (hora de Lima), «Acción» («Creado», «Editado», «Activado» o «Desactivado»), «Antes» y «Después». Por ejemplo, «Emisor de ICBPER: No» y «Emisor de ICBPER: Sí».

Un proveedor sin cambios dice «Este proveedor aún no tiene cambios.». El historial no se puede editar ni borrar.

#### Señales: qué proveedores conviene marcar

La sección «Señales» dice: «Proveedores que varios estudios ya corrigieron o clasificaron igual. Solo se muestran con suficientes estudios.».

| Columna | Qué muestra |
|---|---|
| «RUC» | El proveedor. |
| «Señal» | Qué hicieron los estudios: `DG`, `DGNG` o `DNG` (el destino que sus reglas aprendidas le dan) o `R-ISC` o `R-ICB` (corrección aceptada). |
| «Estudios» | Cuántos **estudios distintos** coinciden. |
| «Acciones» | «Marcar». |

La clave es el mínimo: una celda solo aparece si **3 o más estudios** distintos coinciden. Con 1 o 2 no se muestra ni siquiera el número. Esto protege a cada estudio: no se puede deducir qué hizo uno solo.

- Cuenta estudios, no compras ni clientes: un estudio con 10 clientes cuenta 1.
- Solo cuentan estudios con plan pagado vigente.
- No cuentan las reglas eliminadas ni los estudios que apagaron el aporte (tampoco lo anterior).
- Nunca ves nombres de estudios, clientes, fechas ni cuántas confirmaciones hubo.

Para actuar sobre una señal:

1. En su fila, haz clic en «Marcar».
2. El formulario se rellena con el RUC. En `R-ISC` marca «Emisor de ISC»; en `R-ICB`, «Emisor de ICBPER». En `DG`, `DGNG` o `DNG` solo trae el RUC.
3. Revisa, completa razón social y nota, y haz clic en «Agregar proveedor».

«Marcar» solo prellena. Decidir y guardar es tu responsabilidad. Sin señales: «Aún no hay señales con suficientes estudios.».

## Qué ves en pantalla

| Pantalla | Dirección | Contenido |
|---|---|---|
| «Reglas del motor» | `/configuracion/reglas` | Interruptores R-ISC y R-ICB con «Marcas del catálogo de ContApp»; interruptor «Aportar proveedores con RUC 20 al catálogo compartido» |
| «Compras» de un cliente | `/clientes/<id>/compras` | Filas con «⚠ Con alerta: R-ICB» y la explicación en «Con alerta» |
| «Catálogo de proveedores» | `/admin/catalogo` | «Proveedores del catálogo», «Agregar proveedor», «Historial del proveedor» y «Señales» |


## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Solo un Dueño o Administrador con alcance global puede cambiar las reglas del estudio.» | Tu rol no puede cambiar los interruptores. | Pide a un Dueño o Administrador. |
| «El RUC debe tener 11 dígitos y empezar con 20.» (super-admin) | RUC mal escrito o de una persona natural. | Usa un RUC de empresa. |
| «Ese RUC ya está en el catálogo.» (super-admin) | Ya existe, quizá inactivo. | Búscalo y edítalo o actívalo. |
| «El proveedor cambió mientras lo editabas…» (super-admin) | Otra persona lo guardó antes. | Revisa y repite el cambio. |
| «Revisa los datos del proveedor e inténtalo de nuevo.» (super-admin) | El servidor rechazó algún dato. | Corrige RUC, razón social o nota. |
| «No tienes permiso para realizar esta acción.» | La cuenta no es super-admin. | Usa una cuenta de super-admin. |

Otras reglas:

- **El catálogo es global, pero tu estudio solo ve marcas.** Nunca ve la lista, los conteos ni el «destino típico» de un proveedor.
- **El catálogo ya está listo para todos los estudios, no hay que activarlo.** Solo se pueden apagar R-ISC y R-ICB.
- **No hay marcas automáticas.** Aunque una señal llegue a muchos estudios, el super-admin decide si marca.
- **Aceptar sin marca vigente.** Si quitaron la marca entre la evaluación y tu clic, ContApp te pide «revisar de nuevo».
- **Las marcas no sustituyen al XML.** Sin XML, R-ICB solo avisa; no mueve.
- **Cada conteo exige 3 estudios.** El super-admin no puede bajarlo desde la pantalla.
- **Cambios de plan y de planes quedan auditados.** El super-admin que cambia un plan deja huella, porque eso podría usarse para aislar a un estudio en los conteos ([módulo 04](04-planes-y-limites.md)).

## Pruébalo con los datos de prueba

El seed no trae proveedores en el catálogo: parte de cero. Usa el proveedor `20700000053` (el de la factura F001-3064 con ICBPER 1.50) del contribuyente `20700000002`, periodo `202610`.

**Parte 1 · Super-admin**

1. Entra con `plataforma@seed.contapp.test` → «Administración de plataforma» → «Catálogo». Debe decir «Aún no hay proveedores en el catálogo.» y «Aún no hay señales con suficientes estudios.» (el seed tiene solo dos estudios, menos de 3).
2. Prueba un RUC malo: escribe `10123456789` y haz clic en «Agregar proveedor». Debe salir «El RUC debe tener 11 dígitos y empezar con 20.».
3. Escribe `20700000053`, razón social `BOLSAS PRUEBA S.A.C.`, marca «Emisor de ICBPER», nota `Bolsas plásticas` y haz clic en «Agregar proveedor». Debe salir «Proveedor agregado al catálogo.» con las marcas «ICBPER» y «Activa».
4. Repite el mismo RUC: «Ese RUC ya está en el catálogo.».
5. Haz clic en «Editar», cambia la nota a `Supermercado` y «Guardar cambios»: «Proveedor actualizado.».
6. Haz clic en «Ver historial». Debe haber dos filas, «Editado» arriba y «Creado» abajo, con «Nota: Bolsas plásticas» y «Nota: Supermercado» en «Antes» y «Después» de la primera.

**Parte 2 · Contador**

7. Entra como `ua@seed.contapp.test` → «Reglas del motor». R-ICB y R-ISC muestran «Marcas del catálogo de ContApp». Debe estar encendido «Aportar proveedores con RUC 20 al catálogo compartido».
8. Abre las compras `202610` del contribuyente `20700000002`. F001-3064 tiene ICBPER 1.50 en su columna y no debería tener alerta R-ICB: el XML y el SIRE coinciden.
9. Edita F001-3064: pon ICBPER en `0.00` y «Otros» en `1.50` (el total no cambia). Con el XML simulado cargado, debería aparecer «⚠ Con alerta: R-ICB» con «El XML indica ICBPER 1.50 que no está en su columna».
10. Acepta con «Aceptar sugerencias». «Sugerencia aceptada.»: ICBPER vuelve a 1.50 y «Otros» a 0.00.
11. En «Reglas del motor», apaga R-ICB: «Regla R-ICB desactivada.». Enciéndela de nuevo.

<!-- VERIFICAR: los pasos 9 y 10: que editar una celda reevalúe la fila y muestre R-ICB sin nueva descarga, y que el origen sea «Otros» -->

**Parte 3 · Apagar el aporte**

12. Apaga «Aportar proveedores con RUC 20 al catálogo compartido»: «Aporte al catálogo compartido desactivado.». En «Auditoría» aparece «Cambió el aporte al catálogo compartido». Enciéndelo de nuevo.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo ningún aviso R-ICB. | R-ICB está apagada, no llegó el XML, o el ICBPER ya está en su columna. | Revisa «Reglas del motor» y el XML ([módulo 09](09-lupa-y-xml.md)). |
| Marcaron un proveedor y mis compras viejas siguen igual. | Las marcas rigen en la siguiente evaluación y no cambian lo guardado. | Espera la siguiente descarga o reevalúa. |
| El aviso solo dice «revisar con el XML» y no puedo aceptar. | Es el aviso de proveedor marcado sin XML. | Carga o espera el XML ([módulo 09](09-lupa-y-xml.md)). |
| Dice «revisar de nuevo» al aceptar. | La marca ya no está vigente. | Abre la compra y revisa. |
| No puedo cambiar el interruptor de aporte. | Tu rol no tiene alcance global. | Pide a un Dueño o Administrador. |
| Apagué el aporte, pero el super-admin dice que sigue viendo el proveedor en señales. | Los conteos se recalculan en cada consulta. Si aún aparece, otros 3 estudios coinciden. | Es normal: tu estudio ya no cuenta. |
| No veo «Catálogo» en `/admin`. | La cuenta no es super-admin. | Entra con `plataforma@seed.contapp.test`. |
| La sección «Señales» está vacía. | Ninguna celda llega a 3 estudios con plan pagado. | Es el comportamiento esperado con pocos estudios. |

## Comprueba lo aprendido

1. Un proveedor marcado como emisor de ICBPER trae una fila con ICBPER 0.00 y sin XML. ¿Qué te dice R-ICB y puedes aceptar algo?
2. ¿Qué datos de tu estudio llegan a ContApp cuando aceptas una corrección con el aporte encendido?
3. En «Señales» aparece `R-ISC` con «Estudios» = 3. ¿Qué te dice y qué no?
4. Apagas el aporte. ¿Se borra lo que ya aportaste?
5. El super-admin marca un proveedor hoy. ¿Cambia ya lo que tienes guardado en tus compras?

<details>
<summary>Soluciones</summary>

1. Un aviso: «Proveedor emisor de ICBPER sin ICBPER en la fila: revisar con el XML». No hay sugerencia que aceptar; revisas con el XML.
2. Una fila con tu estudio, el cliente, el RUC del proveedor, qué regla fue y qué compra. Sin montos ni usuario. Tu estudio no puede leerla y el super-admin solo ve un conteo.
3. Que tres estudios distintos con plan pagado aceptaron esa corrección para ese proveedor. No dice cuáles, cuántas veces ni de qué clientes. La decisión de marcar sigue siendo del super-admin.
4. No se borra, pero deja de contar en las señales.
5. No. Rige desde la siguiente evaluación y no cambia lo ya guardado.

</details>

## Para saber más

- Spec: [`docs/specs/033-catalogo-global-icb/spec.md`](../specs/033-catalogo-global-icb/spec.md) (catálogo global, R-ICB y señales).
- Módulos relacionados: [05 · Clientes](05-clientes.md) (eliminar un cliente borra sus confirmaciones), [08 · Compras](08-compras.md), [09 · La lupa y el XML](09-lupa-y-xml.md), [13 · Reglas aprendidas](13-reglas-aprendidas.md) y [04 · Planes y límites](04-planes-y-limites.md).
- Requisitos: RF-081, RF-084, RF-087, RF-089.
