# WhatMeal para pruebas personales

Esta aplicación abre https://what-meal.vercel.app dentro de una vista web nativa mediante Capacitor. Necesita Internet y utiliza el mismo servidor, cuentas y datos que la web. No incorpora bases de datos ni claves SMTP. Es un empaquetado para pruebas personales; no se ha preparado para publicar en las tiendas ni se garantiza su aprobación como aplicación de tienda.

## Archivos

- `WhatMeal-debug.apk`: APK Android firmado con una clave de depuración, instalable en un dispositivo compatible. La clave de depuración de CI puede cambiar entre compilaciones; en ese caso tendrás que desinstalar la versión anterior antes de instalar otra. Tus datos de cuenta y diario permanecen en el servidor.
- `WhatMeal-unsigned.ipa`: aplicación para iPhone/iPad real empaquetada sin firma. No se puede instalar directamente hasta firmarla con tu Apple ID o tu cuenta de desarrollador. No es una compilación para simulador.

El identificador de ambas apps es `com.alexp953.whatmeal`. Android usa los requisitos de Capacitor 8; iOS requiere iOS 16 o posterior. El correo de recuperación se abre en el navegador del dispositivo; utiliza el mismo servidor e invalida las sesiones anteriores cuando cambias la contraseña.

El IPA de iOS, desde la compilación 2, incluye el icono de WhatMeal (plato con marca verde). El icono forma parte del paquete nativo: para actualizarlo hay que volver a firmar e instalar el IPA, conservando el mismo identificador de app en SideStore.

## Notificaciones con SideStore

Desde la compilación 3, **Menú de cuenta → Recordatorios** permite activar avisos locales diarios de desayuno (08:45), comida (14:30) y cena (21:00). Puedes cambiar cada hora y desactivar comidas concretas. Guarda los ajustes y permite las notificaciones cuando el sistema lo solicite. **Enviar prueba** programa un aviso para cinco segundos después.

Los avisos se programan en el sistema del dispositivo y funcionan con la app cerrada, sin conexión ni Apple Developer de pago. Usan la hora local del móvil. Los ajustes se guardan por cuenta en ese dispositivo; al cerrar sesión se pausan, al entrar de nuevo se recuperan y al eliminar la cuenta se borran sus ajustes locales. En Android puede ser necesario permitir también **Alarmas y recordatorios** para respetar las horas elegidas.

Para usar esta función hay que instalar y firmar el nuevo IPA (o instalar el APK actualizado). Las versiones anteriores muestran un mensaje para actualizar. La web en el navegador no programa estos avisos nativos.

Cargar la web dentro del IPA no habilita Web Push en su `WKWebView`. En iOS, Web Push está disponible para una web añadida a la pantalla de inicio desde Safari, con iOS 16.4 o posterior. Esa instalación web es independiente del IPA y no requiere Apple Developer de pago. WhatMeal todavía no está preparada para ese flujo.

Las notificaciones remotas nativas necesitan el permiso de APNs y un perfil de firma compatible; un Apple ID gratuito usado con SideStore no lo proporciona. Los recordatorios locales de esta app usan el permiso de notificaciones del dispositivo y no requieren APNs.

Referencias: [Web Push en iOS y iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) y [capacidades según la cuenta de Apple](https://developer.apple.com/help/account/reference/supported-capabilities-ios).

## Cambiar los correos después de instalar

En Vercel, proyecto `what-meal`, modifica las variables del entorno **Production** y vuelve a desplegar el servidor:

| Variable | Qué cambia |
| --- | --- |
| `PASSWORD_RESET_FROM` | Dirección remitente verificada en Brevo |
| `PASSWORD_RESET_FROM_NAME` | Nombre mostrado; por defecto `WhatMeal` |
| `PASSWORD_RESET_REPLY_TO` | Dirección para las respuestas; vacía usa el remitente |
| `PASSWORD_RESET_SMTP_HOST` | Servidor SMTP |
| `PASSWORD_RESET_SMTP_PORT` | 587 con STARTTLS o 465 con TLS directo |
| `PASSWORD_RESET_SMTP_USER` | Usuario SMTP |
| `PASSWORD_RESET_SMTP_PASSWORD` | Clave SMTP completa |

El código servidor de esta rama tiene que estar desplegado para que se apliquen las dos variables nuevas de nombre y respuesta. Estos cambios no requieren regenerar APK ni IPA. Brevo puede reescribir el dominio del remitente al usar una dirección de Gmail; cambiar el nombre o Reply-To no elimina esa política.

Cambiar el servidor web o el identificador de la app sí requiere modificar `capacitor.config.json`, ejecutar `npm run sync` y volver a compilar.

## Android

Descarga el APK, ábrelo en el dispositivo y permite la instalación desde esa fuente cuando Android lo solicite. Es una compilación de pruebas, no una versión de Google Play. Se utiliza un WebView actualizado para el acceso y el diario.

## Firmar para iPhone/iPad

La vía con herramientas de Apple necesita un Mac con Xcode:

1. Instala las dependencias con Node 24: `cd mobile && npm ci && npx cap sync ios`.
2. Ejecuta `npm run ios` para abrir `ios/App/App.xcodeproj` en Xcode.
3. En **Xcode → Settings → Accounts**, añade tú mismo tu Apple ID.
4. Selecciona el proyecto **App**, el target **App** y **Signing & Capabilities**. Activa **Automatically manage signing** y elige tu equipo. Con un Apple ID gratuito, utiliza tu **Personal Team** y, si Xcode lo solicita, un identificador de paquete propio.
5. Conecta el iPhone, confía en el Mac, habilita **Developer Mode** si se solicita y selecciona el dispositivo como destino.
6. Pulsa **Run**. Xcode firma e instala la aplicación. La firma de un Personal Team gratuito tiene limitaciones y suele exigir reinstalar/renovar a los siete días.

Xcode vuelve a compilar el proyecto al firmarlo. Para firmar el IPA ya generado puedes utilizar una herramienta de firma compatible, por ejemplo Sideloadly, en tu ordenador; introduce el Apple ID únicamente en la herramienta que hayas elegido, nunca en el chat. La disponibilidad de exportación/distribución de un IPA firmado depende del tipo de cuenta y perfil de aprovisionamiento. Un IPA sin firma no puede instalarse por AirDrop, Safari o TestFlight por sí solo.

## Compilación reproducible

El workflow **Mobile packages** genera Android en Linux e iOS en macOS, y publica los archivos como artefactos durante 30 días. Puede lanzarse manualmente cuando el workflow esté en la rama predeterminada o mediante un push a la rama `codex/mobile-packages`. No necesita certificados, claves SMTP ni secretos de producción.

Para Android local necesitas JDK 21 y el SDK indicado en `android/variables.gradle`; ejecuta `npm ci`, `npx cap sync android` y `cd android && ./gradlew assembleDebug`. Para iOS local utiliza los pasos de Xcode anteriores.
