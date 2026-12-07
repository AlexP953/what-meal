# Diagnóstico de producción

Esta guía documenta el flujo de registro, inicio de sesión y recuperación de
contraseña en Vercel. Su objetivo es separar un fallo del navegador, del origen
de la petición, de la configuración de Vercel, de la conexión MongoDB y de la
autenticación de una cuenta.

## Flujo que se debe comprobar

```text
/register o /login
        │
        ├─ POST /api/users
        │       └─ límite de acceso → MongoDB → User.create
        │
        └─ POST /api/auth/callback/credentials
                └─ límite de acceso → MongoDB → User.findOne → Auth.js
```

Una página que responde `200` solo demuestra que Next.js puede servir la
interfaz. No demuestra que la función pueda conectarse a MongoDB.

## Evidencia mínima por incidente

Anota siempre estos datos, sin copiar secretos:

1. Hora local y hora UTC aproximada del intento.
2. URL completa, preferiblemente el dominio canónico de producción.
3. Ruta y método, por ejemplo `POST /api/users`.
4. Código HTTP y cuerpo público `{ error, code }`, si existe.
5. Deployment ID y rama que aparecen en Vercel.
6. Entorno de Vercel: `production`, `preview` o `development`.
7. `requestId` o `x-vercel-id` de la petición.

En el plan Hobby los logs runtime tienen una retención corta. Consulta los
logs inmediatamente después de reproducir el error, no horas después.

## Variables de producción

Las variables que consume el servidor son:

| Variable | Entorno | Función |
| --- | --- | --- |
| `MONGODB_URI` | Production | URI privada del usuario de Database Access de Atlas |
| `MONGODB_DB` | Production | Nombre de la base, normalmente `whatmeal` |
| `AUTH_URL` | Production | Origen HTTPS canónico, con `/` final |
| `AUTH_SECRET` | Production | Secreto de Auth.js de al menos 32 caracteres |
| `NEXTAUTH_SECRET` | Production | Nombre legado aceptado si falta `AUTH_SECRET` |

`MONGODB_URI` y los secretos deben ser de tipo **Secret**. El tipo Config no
impide necesariamente la ejecución, pero permite que miembros autorizados
vean el valor y debe tratarse como una incidencia de seguridad.

Cambiar una variable no cambia un deployment ya creado. Después de guardarla,
hay que crear un deployment nuevo y comprobar que está `READY`. El intento de
prueba debe hacerse en `https://what-meal.vercel.app`, no en un hostname único
de deployment. Un hostname distinto puede provocar `FORBIDDEN_ORIGIN` cuando
`AUTH_URL` apunta al dominio canónico.

## Interpretación de códigos HTTP

| Código | Código de aplicación | Lectura operativa |
| --- | --- | --- |
| `201` | — | Registro guardado correctamente |
| `401` | `UNAUTHORIZED` | Falta una sesión o las credenciales no son válidas |
| `403` | `FORBIDDEN_ORIGIN` | `Origin` o Fetch Metadata no coincide con `AUTH_URL` |
| `409` | `EMAIL_EXISTS` | El correo ya existe |
| `429` | `RATE_LIMITED` | El límite distribuido de MongoDB bloqueó el intento |
| `500` | `INTERNAL_ERROR` | Error inesperado o configuración inválida no clasificada |
| `503` | `PERSISTENCE_UNAVAILABLE` | No se pudo verificar o usar MongoDB |

`Authentication failed CredentialsSignin` por sí solo no distingue una
contraseña incorrecta de un fallo de persistencia. El adaptador de Auth.js
conserva el código público y los logs de diagnóstico añaden la fase interna.

## Eventos de diagnóstico

Los eventos se escriben como JSON en `stderr` para poder filtrarlos en Vercel.
No contienen cuerpo de la petición, correo, contraseña, cookies, tokens ni la
URI completa de MongoDB.

| Evento | Significado |
| --- | --- |
| `auth.configuration_invalid` | `AUTH_URL` o el secreto de Auth.js no es válido |
| `auth.credentials.persistence_failed` | El login falló al reservar límite, conectar o consultar MongoDB |
| `auth.failure` | Auth.js terminó con un error; correlacionar con el evento anterior |
| `auth.session_account_verification_failed` | No se pudo verificar la cuenta incluida en una sesión |
| `persistence.configuration_invalid` | Falta o es inválida `MONGODB_URI` o `MONGODB_DB` |
| `persistence.connection_failed` | MongoDB rechazó, no resolvió o agotó el tiempo de conexión |
| `persistence.connection_ready` | La conexión se estableció correctamente |
| `api.users.registration_failed` | Falló el límite, la conexión o `User.create` |
| `api.users.list_failed` | Falló la consulta administrativa de cuentas |
| `request_origin.configuration_invalid` | No se pudo construir el origen esperado |
| `request_origin.rejected` | El origen o Fetch Metadata fue rechazado |
| `password_reset.request_failed` | Falló la reserva o consulta de recuperación |
| `password_reset.delivery_failed` | Falló la entrega SMTP en el trabajo posterior |
| `password_reset.confirm_failed` | Falló la consulta o escritura del canje |
| `password_reset.release_work_failed` | No se pudo liberar una reserva fallida |

Cada evento incluye una marca temporal, una ruta cuando existe, el método, un
identificador de correlación y, en fallos, nombre, código, `codeName`, mensaje
redactado y las primeras líneas de la pila. En `password_reset.delivery_failed`,
el mensaje también conserva solo `host`, `port`, `secure`, si la autenticación
estaba activa y los metadatos SMTP seguros (`code`, `responseCode`, `command`),
nunca la respuesta SMTP completa ni credenciales. El destino MongoDB solo
incluye esquema, hostname, base de datos y si había usuario en la URI.

## Procedimiento para un nuevo fallo

1. Comprueba que el último deployment está `READY` y que es `production`.
2. Abre el dominio canónico y reproduce una sola operación.
3. Guarda la hora exacta y el `requestId`.
4. Filtra Vercel Runtime Logs por ese deployment y la ventana de los últimos
   30 minutos.
5. Busca primero `persistence.configuration_invalid` y
   `persistence.connection_failed`.
6. Si aparece `connection_ready` pero luego falla una consulta, revisa roles
   del usuario de Database Access y permisos sobre `whatmeal`.
7. Si aparece `request_origin.rejected`, compara `expectedOrigin` con el
   dominio usado en el navegador; no cambies `AUTH_URL` a un hostname temporal.
8. Si no aparece ningún evento para la ruta, el fallo está antes de la función:
   validación HTML del formulario, navegador, dominio equivocado o protección
   de Vercel. Comprueba Request Logs, no solo Runtime Logs.

## Seguridad de los logs

No pegues en issues, chats ni capturas:

- `MONGODB_URI` completa;
- contraseñas de Atlas o de usuarios de What Meal;
- `AUTH_SECRET` o `NEXTAUTH_SECRET`;
- cookies, tokens de recuperación o cabeceras `Authorization`;
- cuerpos de peticiones con correo o contraseña.

Si una captura expone un secreto, rótalo antes de continuar con el diagnóstico.
