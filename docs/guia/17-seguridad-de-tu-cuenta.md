# 17 · Seguridad de tu cuenta

> Anterior: [16 · Gastos no deducibles](16-gastos-no-deducibles.md) · Siguiente: [18 · Catálogo de proveedores](18-catalogo-de-proveedores.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder activar la verificación en dos pasos con una aplicación autenticadora, guardar y usar tus códigos de recuperación, iniciar sesión con el código, revisar y cerrar las sesiones abiertas de tu cuenta, y saber qué hacer si pierdes el teléfono.

## Para qué sirve

Una contraseña puede filtrarse: la usaste en otro sitio, alguien la vio escribirla o la adivinó. Con ContApp, esa persona vería los clientes, las credenciales guardadas y los archivos de todo tu estudio.

La **verificación en dos pasos** agrega una segunda llave. Además de tu contraseña, ContApp te pide un código de 6 dígitos que cambia cada 30 segundos y que solo muestra la aplicación instalada en tu teléfono. Quien tenga solo la contraseña no entra.

Es como la caja fuerte del estudio con dos cerraduras: la llave la tienes tú, y la combinación también. Robar una sola no abre nada.

En esta pantalla además:

- **Guardas códigos de recuperación**, por si pierdes el teléfono.
- **Ves dónde tienes la sesión abierta** (navegador, sistema y última vez que se usó) y cierras las que no reconoces.
- **Recibes un aviso por correo** cada vez que cambia la protección de tu cuenta.

La activas una vez, al empezar. Después la usas en cada inicio de sesión.

## Quién puede usarlo

Cualquier persona con cuenta puede activarla, sin importar su rol. Para algunas es obligatoria.

| Quién eres | ¿La puedes activar? | ¿La puedes desactivar? | ¿Es obligatoria? |
|---|---|---|---|
| Dueño | Sí | No | Sí |
| Administrador | Sí | No | Sí |
| Persona con un rol propio que tenga `usuarios.gestionar`, `roles.gestionar`, `plan.gestionar` o `credenciales.editar` ([módulo 03](03-equipo-roles-asignaciones.md)) | Sí | No | Sí |
| Contador, Asistente, Lectura y otros roles propios | Sí | Sí | No, es opcional |
| Super-admin de plataforma | Sí | No | Sí |

- La obligación mira **todos tus estudios**. Si en uno eres Contador y en otro eres Administrador, te la exigen.
- Un Contador de sistema no la tiene obligatoria, aunque su rol incluya `credenciales.editar`. En un rol propio sí: ahí cualquiera de los cuatro permisos la hace obligatoria.
- Cada persona gestiona solo **su propia** verificación y sus propias sesiones. Ni el Dueño puede ver o cerrar las sesiones de otro miembro.

## Antes de empezar

- Instala en tu teléfono una **aplicación autenticadora** (cualquiera que genere códigos TOTP de 6 dígitos cada 30 segundos). No uses el SMS: ContApp no lo admite.
- Ten a mano tu contraseña actual. Te la pedirán para activar, para desactivar y para generar códigos nuevos.
- Ten a la vista la hora correcta en tu teléfono. Un reloj atrasado por más de un minuto genera códigos que ContApp rechaza.
- Para ver los avisos por correo en tu entorno de prueba, usa Mailpit (`CORREO_PROVIDER=smtp`, [módulo 01](01-preparar-entorno.md#ver-los-correos-que-envía-contapp)). Con `consola` aparecen en la terminal.

## Paso a paso

### Activar la verificación en dos pasos

1. Abre «Seguridad»: está al pie del menú lateral, junto a «Cambiar contraseña» (en celular, dentro de «Más»). También puedes entrar directo a `/cuenta/seguridad`.
2. En la tarjeta «Verificación en dos pasos» haz clic en «Activar la verificación en dos pasos».
3. Escribe tu «Contraseña actual» y haz clic en «Continuar».
4. Aparece un **código QR**. En tu aplicación autenticadora, elige agregar una cuenta y escanea el QR con la cámara del teléfono.
5. La aplicación empieza a mostrar un número de 6 dígitos. Escríbelo en «Código de verificación» y haz clic en «Confirmar».

**Resultado esperado:** la tarjeta dice «La verificación en dos pasos está activa.» y arriba aparecen tus **10 códigos de recuperación** (ver la sección siguiente). Te llega el correo «Activaste la verificación en dos pasos en ContApp». Tus otras sesiones abiertas, en cualquier navegador, se cierran.

- El QR vale **10 minutos**. Si se vence, vuelve a empezar desde el paso 2.
- El QR es el único modo de vincular la aplicación: la pantalla no muestra una clave para escribir a mano.- Si tu aplicación autenticadora corre en la misma computadora donde ves ContApp, no podrás escanear el QR con ella. Usa la del teléfono.
- Nadie, ni el administrador de ContApp, puede ver el secreto vinculado a tu aplicación: se guarda cifrado.

### Guardar los códigos de recuperación

Al confirmar, ContApp te muestra 10 códigos con la forma `XXXX-XXXX-XXXX`. Son tu salida de emergencia si pierdes el teléfono.

1. Lee el aviso: «Guarda estos códigos de recuperación en un lugar seguro. Cada uno sirve una sola vez y no volverás a verlos.».
2. Cópialos o imprímelos y guárdalos donde no los vea cualquiera: un gestor de contraseñas o un sobre en la caja fuerte del estudio. No los dejes en el mismo teléfono de la aplicación.
3. Cuando los tengas guardados, haz clic en «Ya guardé mis códigos».

**Resultado esperado:** los códigos desaparecen de la pantalla y no se pueden volver a ver. Si cierras la pestaña antes de guardarlos, genera otros (ver más abajo).

- Cada código sirve **una sola vez**. Al usarlo, queda anulado.
- ContApp no guarda los códigos tal como los ves, sino una huella. Por eso no puede mostrártelos otra vez.

### Iniciar sesión con el código

1. En «Ingresar a ContApp» escribe tu «Correo» y «Contraseña» y haz clic en «Ingresar».
2. Cambia la pantalla a «Verificación en dos pasos». Abre tu aplicación autenticadora y escribe el número en «Código de verificación».
3. Haz clic en «Verificar».

**Resultado esperado:** entras igual que sin verificación: directo al inicio si tienes un solo estudio, o a «Elige tu estudio» si tienes varios ([módulo 02](02-entrar-a-contapp.md)).

- Tienes **5 minutos** entre la contraseña y el código. Si te pasas, ves «La sesión caducó. Ingresa de nuevo.» y vuelves a escribir la contraseña.
- Un mismo código no se acepta dos veces. Si falló justo al cambiar el número, espera el siguiente y vuelve a intentarlo.

### Iniciar sesión con un código de recuperación

Úsalo cuando no tengas el teléfono a mano.

1. En la pantalla «Verificación en dos pasos», haz clic en «Usar un código de recuperación».
2. Escribe uno de tus códigos en «Código de recuperación» (las letras se aceptan en mayúscula o minúscula).
3. Haz clic en «Verificar».

**Resultado esperado:** entras y ese código queda anulado. Te llega el correo «Se usó un código de recuperación en tu cuenta de ContApp». Si no fuiste tú, cambia tu contraseña de inmediato.

Para volver al código de la aplicación, haz clic en «Usar el código de mi aplicación».

Cuando te queden pocos códigos, genera un juego nuevo.

### Generar códigos de recuperación nuevos

1. En «Seguridad», con la verificación activa, haz clic en «Generar códigos de recuperación nuevos».
2. Escribe tu «Contraseña actual» y un «Código de verificación» de tu aplicación.
3. Haz clic en «Generar códigos».

**Resultado esperado:** aparecen 10 códigos nuevos. **Los anteriores dejan de servir**, aunque no los hayas usado. Guárdalos y haz clic en «Ya guardé mis códigos». Si te arrepientes, «Cancelar» cierra el formulario sin cambiar nada.

### Cuando tu estudio te exige la verificación

Si eres Dueño, Administrador o tienes un rol propio con permisos sensibles, la verificación es obligatoria y **no tiene plazo**: se te exige desde tu siguiente inicio de sesión, aunque ya hubieras entrado antes.

1. Ingresas con tu correo y tu contraseña como siempre. ContApp te deja entrar.
2. Ves el aviso «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.» y te lleva a «Seguridad». Cualquier otra pantalla te devuelve ahí.
3. Activa la verificación como en la primera sección.

**Resultado esperado:** al confirmar el código, el aviso desaparece y ya puedes usar el menú completo. La tarjeta de «Seguridad» ya no ofrece «Desactivar la verificación en dos pasos». Si el sistema rechaza una desactivación, ves «Tu rol exige la verificación en dos pasos; no se puede desactivar.».

Mientras no actives la verificación, solo puedes hacer cuatro cosas: activarla, ver tus sesiones, elegir estudio y cerrar sesión.

Esto también cubre al cambio de rol. Si le das a alguien un rol propio con un permiso sensible ([módulo 03](03-equipo-roles-asignaciones.md)), esa persona queda obligada en su siguiente clic.

### Aceptar una invitación o registrar un estudio con una cuenta que ya existe

Estas pantallas también piden el paso del código.

- **Cuenta con la verificación activa.** Después de escribir tu contraseña, ves «Ingresa el código de verificación para aceptar la invitación.» (o «…para crear el estudio.»). Escribe el código y se completa el trámite.
- **Rol que la exige y cuenta sin verificación.** La página te avisa «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.», con el botón «Ir a Seguridad» y la indicación de volver a abrir el enlace. Activa la verificación y **vuelve a abrir el enlace del correo**: el trámite no queda a medias.

### Ver tus sesiones abiertas y cerrarlas

1. Abre «Seguridad» y baja a la tarjeta «Sesiones activas».
2. Cada fila muestra el dispositivo («Chrome en Windows»), la red (recortada, sin el último tramo de la dirección) y «Último uso: <fecha y hora de Lima>». La tuya lleva la etiqueta «Esta sesión».
3. Para cerrar una, haz clic en «Revocar» en su fila. Para cerrar todas menos la tuya, haz clic en «Revocar las demás sesiones».

**Resultado esperado:** la fila desaparece. La persona que usaba esa sesión, en su siguiente clic, vuelve a «Ingresar a ContApp».

- La lista solo muestra **tus** sesiones vigentes. No hay botón para cerrar la actual: usa «Cerrar sesión».
- Si no reconoces un dispositivo, revócalo y **cambia tu contraseña** ([módulo 02](02-entrar-a-contapp.md)): eso cierra todas las demás.
- ContApp resume el dispositivo en «Navegador en Sistema» o «Otro». No guarda ni muestra más datos.

### Desactivar la verificación (solo si no es obligatoria)

1. En «Seguridad», haz clic en «Desactivar la verificación en dos pasos».
2. Escribe tu «Contraseña actual» y un «Código de verificación».
3. Haz clic en «Confirmar desactivación».

**Resultado esperado:** «Verificación en dos pasos desactivada.», un correo «Desactivaste la verificación en dos pasos en ContApp» y el cierre de tus otras sesiones. Desde ahora, solo se pide la contraseña.

El botón no aparece si eres Dueño, Administrador o tu rol la exige.

### Si pierdes el teléfono

Tienes dos caminos.

1. **Con un código de recuperación.** Inicia sesión como se explicó arriba: te sirve para seguir trabajando ese día. Pero no puedes generar códigos nuevos ni desactivar la verificación, porque ambas acciones piden un código de la aplicación. Para vincular el teléfono nuevo, pide el restablecimiento (camino 2).
2. **Sin ningún código.** Un administrador de la plataforma ContApp debe restablecer tu verificación. Se hace con el comando de mantenimiento `db:totp-restablecer`, que el administrador ejecuta indicando solo tu correo.

Lo que hace el restablecimiento:

- Borra tu aplicación vinculada y todos tus códigos de recuperación.
- Cierra **todas** tus sesiones, en cualquier dispositivo.
- **No cambia tu contraseña.**
- Te envía el correo «Se restableció la verificación en dos pasos de tu cuenta de ContApp».
- Deja una anotación del evento.

Después, ingresas con tu contraseña. Si tu rol la exige, ContApp te lleva a «Seguridad» para activarla de nuevo con el teléfono nuevo.

Por seguridad, el administrador debe confirmar primero que eres tú, por ejemplo por una llamada. El comando siempre responde lo mismo («solicitud procesada»), exista o no el correo. Nadie puede averiguar con él qué cuentas existen.

> Restablecer la contraseña con «Olvidé mi contraseña» **no** salta la verificación: sigues necesitando el código.

## Qué ves en pantalla

![Pantalla «Seguridad» con la verificación en dos pasos activa y la lista de sesiones activas](web/img/seguridad.png)

![Paso «Verificación en dos pasos» del inicio de sesión, con el campo «Código de verificación»](web/img/login-codigo.png)

![Pantalla «Seguridad» de una cuenta que exige la verificación en dos pasos y todavía no la activó](web/img/seguridad-exigida.png)

| Pantalla | Dirección | Título | Qué contiene |
|---|---|---|---|
| Seguridad | `/cuenta/seguridad` | «Seguridad» («Protege tu cuenta y revisa dónde tienes la sesión abierta.») | Tarjeta «Verificación en dos pasos» y tarjeta «Sesiones activas» |
| Paso del código | `/login` | «Verificación en dos pasos» | «Código de verificación» o «Código de recuperación», «Verificar», enlace para cambiar de código |

La tarjeta «Verificación en dos pasos» cambia según tu situación:

| Situación | Qué ves |
|---|---|
| Sin verificación | «Activar la verificación en dos pasos». Si es obligatoria, además el aviso «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.». |
| Con verificación | «La verificación en dos pasos está activa.», «Generar códigos de recuperación nuevos» y, si no es obligatoria, «Desactivar la verificación en dos pasos». |

### Correos que te envía ContApp en este módulo

| Asunto | Cuándo llega |
|---|---|
| «Activaste la verificación en dos pasos en ContApp» | Al confirmar el primer código |
| «Desactivaste la verificación en dos pasos en ContApp» | Al desactivarla |
| «Se usó un código de recuperación en tu cuenta de ContApp» | Cada vez que entras con un código de recuperación |
| «Se restableció la verificación en dos pasos de tu cuenta de ContApp» | Cuando el administrador de la plataforma la restablece |

Cada correo dice qué pasó, la fecha y hora de Lima, el dispositivo y la red. **Nunca** trae un código, una clave ni un enlace en el que hacer clic. Termina con: «Si no reconoces este cambio, cambia tu contraseña de inmediato y avisa al administrador de tu estudio.».

## Reglas y límites

**Códigos erróneos.** Cada código equivocado cuenta, sea de la aplicación o de recuperación. Al **quinto** error en 15 minutos, la cuenta se bloquea **15 minutos**, con el mismo contador que la contraseña ([módulo 02](02-entrar-a-contapp.md)). Entonces ves «La sesión caducó. Ingresa de nuevo.» o «Demasiados intentos. Inténtalo de nuevo en unos minutos.». Espera y vuelve a empezar. <!-- VERIFICAR: cuál de los dos mensajes sale exactamente al quinto error (depende de si la sesión pendiente se revoca antes de responder). -->

**Tolerancia del reloj.** ContApp acepta el código del momento y el de 30 segundos antes o después. Con un reloj más desfasado, ningún código funcionará.

**Un código, un uso.** Un código de la aplicación no sirve dos veces. Uno de recuperación tampoco.

**Sin «recordar este equipo».** El código se pide en cada inicio de sesión, aunque entres desde la misma computadora.

**Qué cierra tus otras sesiones.** Activar o desactivar la verificación, cambiar o restablecer tu contraseña, y el restablecimiento del administrador.

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «El código no es correcto.» | Número mal escrito, código vencido, ya usado, o reloj del teléfono desfasado. | Espera al código siguiente y escríbelo de nuevo. Revisa la hora del teléfono. |
| «La contraseña no es correcta.» | Al activar, escribiste mal tu contraseña actual. | Escríbela de nuevo. |
| «La contraseña o el código no son correctos.» | Al desactivar o generar códigos nuevos, uno de los dos datos falla. | Revisa ambos. |
| «Tu rol exige la verificación en dos pasos; no se puede desactivar.» | Eres Dueño, Administrador o tu rol propio la exige. | No hay solución: es una regla del estudio. |
| «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.» | Tu rol la exige y aún no la activas. | Haz clic en «Ir a Seguridad» y actívala. |
| «La sesión caducó. Ingresa de nuevo.» | Pasaron más de 5 minutos entre la contraseña y el código, o te bloqueaste por errores. | Ingresa de nuevo. Si te bloqueaste, espera 15 minutos. |
| «Demasiados intentos. Inténtalo de nuevo en unos minutos.» | Superaste el límite de intentos. | Espera unos minutos. |
| «No se pudo revocar la sesión. Inténtalo de nuevo.» | Falló el cierre de esa sesión. | Repite. Si sigue, cambia tu contraseña. |
| «No se pudieron cargar las sesiones. Inténtalo de nuevo.» | La lista no cargó. | Recarga la página. |
| «Ocurrió un error. Inténtalo de nuevo.» | Falla momentánea. | Repite la acción. |

## Pruébalo con los datos de prueba

Necesitas Mailpit activo ([módulo 01](01-preparar-entorno.md#ver-los-correos-que-envía-contapp)) y una aplicación autenticadora en tu teléfono. Usa a `ua@seed.contapp.test` (Dueño del «Estudio A (seed)»), contraseña de desarrollo `desarrollo-contapp-2026`. Como es Dueño, la verificación le es obligatoria.

1. **Exigencia.** Entra con `ua`. Ves «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.» y terminas en «Seguridad». Haz clic en «Clientes» en el menú: vuelves a «Seguridad».
2. **Activar.** Haz clic en «Activar la verificación en dos pasos», escribe la contraseña y escanea el QR con tu teléfono. Escribe el código en «Confirmar». Debes ver «La verificación en dos pasos está activa.» y los 10 códigos.
3. **Guardar.** Copia dos códigos en un archivo temporal y haz clic en «Ya guardé mis códigos». Los códigos desaparecen. En Mailpit (`http://localhost:8025`) llega «Activaste la verificación en dos pasos en ContApp». Revisa que no trae códigos ni enlaces.
4. **Sin botón de desactivar.** En «Seguridad» no existe «Desactivar la verificación en dos pasos»: `ua` es Dueño.
5. **Ingresar con código.** Cierra sesión y entra de nuevo. Después de la contraseña ves «Verificación en dos pasos». Escribe un número equivocado: «El código no es correcto.». Escribe el correcto: entras directo al inicio.
6. **Código de recuperación.** Cierra sesión, entra, haz clic en «Usar un código de recuperación» y escribe uno de los dos que guardaste. Entras. En Mailpit llega «Se usó un código de recuperación en tu cuenta de ContApp». Repite con **el mismo** código: ahora debe fallar con «El código no es correcto.».
7. **Dos sesiones.** Abre una ventana privada y entra con `ua` (con código). En la ventana normal, abre «Seguridad»: «Sesiones activas» muestra dos filas, una con «Esta sesión». Haz clic en «Revocar» en la otra. En la ventana privada, haz clic en cualquier enlace: terminas en «Ingresar a ContApp».
8. **Códigos nuevos.** Haz clic en «Generar códigos de recuperación nuevos», escribe la contraseña y un código y haz clic en «Generar códigos». Guarda los nuevos. El código de recuperación que te quedaba del paso 3 ya no sirve: cierra sesión, intenta entrar con él y debe fallar.
9. **Bloqueo (opcional, bloquea la cuenta 15 minutos).** Cierra sesión y en el paso del código escribe 5 números equivocados seguidos. Después, la cuenta no entra ni con el código correcto. Espera 15 minutos o restablece la contraseña antes de seguir.
10. **Teléfono perdido (solo si administras tu entorno).** Pide que se ejecute `db:totp-restablecer` con el correo `ua@seed.contapp.test`. Responde «solicitud procesada». En Mailpit llega «Se restableció la verificación en dos pasos de tu cuenta de ContApp». Entra con la contraseña: no pide código y te lleva a «Seguridad» para activarla otra vez.

> Con `ua` activado, los demás módulos piden el código al entrar. Si prefieres no usar tu teléfono en los otros ejercicios, usa `uab@seed.contapp.test` (Contador, no obligado), o restablece a `ua` al terminar. Anota los códigos de recuperación mientras practicas.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| El código de mi aplicación siempre sale incorrecto | La hora del teléfono está desfasada. | Activa la hora automática del teléfono y espera al código siguiente. |
| Se me acabó el tiempo en el paso del código | Pasaron más de 5 minutos desde la contraseña. | Ingresa de nuevo. |
| No puedo escanear el QR | La aplicación autenticadora está en la misma computadora o no tiene cámara. | Usa la aplicación del teléfono. |
| Cerré la pestaña sin guardar los códigos | Los códigos se muestran una sola vez. | Genera nuevos desde «Seguridad». |
| Perdí el teléfono y los códigos | No queda ningún segundo factor. | Pide a un administrador de la plataforma que restablezca tu verificación. |
| Soy Dueño y quiero desactivarla | Es obligatoria para tu rol. | No se puede. Si cambias de teléfono, genera códigos nuevos o pide el restablecimiento. |
| Aceptar una invitación me lleva a «Seguridad» | Tu rol nuevo la exige y aún no la activas. | Actívala y **vuelve a abrir el enlace** de la invitación. |
| Un miembro de mi equipo no puede entrar a ninguna pantalla | Su rol la exige y no la ha activado. | Que abra «Seguridad» y la active. Tú no puedes hacerlo por él. |
| Me llegó un correo de «código de recuperación» y no fui yo | Alguien tiene tu contraseña y uno de tus códigos. | Cambia tu contraseña de inmediato, revoca las demás sesiones y avisa al administrador de tu estudio. |
| Mis otras computadoras me pidieron ingresar de nuevo | Activar o desactivar la verificación cierra las otras sesiones. | Ingresa de nuevo con el código. |

## Comprueba lo aprendido

1. Eres Contador y no tienes la verificación activa. ¿Te la pueden exigir de un día para otro? ¿En qué caso?
2. Un Dueño pregunta por qué no ve el botón «Desactivar la verificación en dos pasos». ¿Qué le respondes?
3. Usaste un código de recuperación para entrar. ¿Qué pasa con ese código y qué correo te llega? ¿Qué te conviene hacer después?
4. Ves en «Sesiones activas» una fila «Otro» que no reconoces. ¿Qué haces, en orden?
5. Perdiste el teléfono y no guardaste los códigos. ¿Puede el Dueño del estudio restablecer tu verificación desde «Usuarios»?

<details>
<summary>Soluciones</summary>

1. Sí, si te dan un rol propio con `usuarios.gestionar`, `roles.gestionar`, `plan.gestionar` o `credenciales.editar`, o si te hacen Administrador o Dueño en cualquier estudio. Se te exige desde tu siguiente clic.
2. Que su rol la exige y por eso no se puede desactivar. Es una regla de seguridad para quien administra el estudio.
3. El código queda anulado y te llega «Se usó un código de recuperación en tu cuenta de ContApp». Conviene entrar a «Seguridad» y generar códigos nuevos (con un código de tu aplicación). Si ya no tienes la aplicación, pide el restablecimiento.
4. Haces clic en «Revocar» en esa fila, y luego cambias tu contraseña. Eso cierra además todas las demás sesiones.
5. No. El restablecimiento lo hace un administrador de la plataforma ContApp, no el Dueño. «Usuarios» no tiene esa opción.

</details>

## Para saber más

- Curso técnico: [07 · Seguridad: cifrado de credenciales y sesiones](../curso/07-seguridad-cifrado-y-sesiones.md)
- Spec: [`docs/specs/029-cuenta-segura/spec.md`](../specs/029-cuenta-segura/spec.md) (verificación en dos pasos, códigos de recuperación y sesiones) y [`cierre.md`](../specs/029-cuenta-segura/cierre.md)
- Requisitos: RF-012, RF-014, RF-015 (segundo paso) · RNF-004, RNF-007, RNF-009.
