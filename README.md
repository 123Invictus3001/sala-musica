# Sala Musical

Una página web para escuchar música **al mismo tiempo** con tus amigos. Pegan links o buscan canciones, todos oyen lo mismo en sincronía, hay charla de texto para cuando la música está muy fuerte y una llamada de voz opcional.

- Entran por un link, **como invitado** (solo un nombre), **creando cuenta** o **iniciando sesión**.
- Cola compartida con links de **YouTube, YouTube Music y SoundCloud**. Si pegas una **playlist**, se agregan **todas** sus canciones, sin importar cuántas sean (hasta 5000; se puede subir).
- **Buscador** de YouTube Music, YouTube, SoundCloud y Spotify. Tú eliges con qué plataforma se reproduce.
- Cambiar de canción, pausar o adelantar lo ve **todo el mundo**. El **volumen es individual**.
- **Luz del contorno**: un resplandor alrededor de la pantalla con los colores de la portada, que late con la música. Se ajusta con el botón del sol. En Chrome o Edge de PC puede seguir el **ritmo real** si compartes el audio de la pestaña.
- **Configuración de cada quien** (botón de los controles): color de la portada, un tono, una paleta de cuatro colores con rueda, o arcoíris; grosor, brillo, golpes, y qué se ve en el modo Ambiente. Se guarda en cada navegador, por cuenta.
- **Luz en todo el escritorio** (Windows 10 y 11): programa aparte, `LuzSala.exe`, que se descarga desde esa misma ventana. Sigue cualquier música que suene en la PC.
- **Cambiar de plataforma sin cortar la canción**: YT Music, YouTube y SoundCloud, en el mismo segundo. Si una falla, la sala prueba en las otras antes de saltarla.
- **Seguir con parecidas**: cuando se acaba la cola, continúa con canciones similares.
- **Letra automática** (LRCLIB y, si no está ahí, YouTube Music o lyrics.ovh) y **modo Ambiente** a pantalla completa: ver portada, ver letra como karaoke, o las dos.
- **Charla de texto** con aviso de mensajes nuevos.
- **Llamada de voz**: no se entra sola, hay un botón **Unirme a la llamada**. Ahí eliges micrófono y salida de las voces entre los dispositivos que detecte tu PC (parlantes, audífonos, los de la computadora), puedes entrar solo escuchando, y la música **baja sola cuando alguien habla**.
- Más: votar canciones para que suenen antes, «poner de siguiente», mezclar, repetir, el anfitrión puede dejar el control solo para él, volumen por persona en la llamada, reconexión automática.

## Publicarla en internet (sin tu PC)

La sala vive en **Render** y el código en **GitHub**. Cada vez que se sube un cambio a GitHub, Render actualiza la página solo. Tus amigos y tú entran por un link fijo, por ejemplo `https://sala-musical.onrender.com`.

1. Sube esta carpeta a un repositorio de GitHub.
2. En https://render.com entra con tu cuenta de GitHub → **New → Blueprint** → elige el repositorio. Render lee `render.yaml` y lo configura todo solo.
3. Cuando diga *Live*, abre el link que te da Render. Crea la sala y usa **Compartir**.

Bueno saber del plan gratis:
- Si **nadie** la usa en 15 minutos, se duerme. La primera persona que entre después espera alrededor de un minuto. Mientras alguien está en una sala, la página la mantiene despierta sola.
- Al reiniciarse (cuando se duerme o con cada actualización) se pierden las salas abiertas **y las cuentas creadas**. Entrar como invitado siempre funciona.
- Las llaves de Spotify o TURN van en Render → tu servicio → **Environment** (los mismos nombres que en `.env.example`).

## Cómo usarla en tu PC (opcional, para probar)

1. Instala **Node.js** (versión LTS) desde https://nodejs.org
2. Abre **`iniciar.bat`** (doble clic). La primera vez instala lo necesario.
3. Entra a **http://localhost:3000**.

Sin Windows: `npm install` y luego `npm start`.

## Spotify (opcional)

- **Pegar una canción de Spotify** funciona sin configurar nada.
- **Buscar en Spotify** y **playlists/álbumes de Spotify** necesitan dos llaves gratuitas:
  1. https://developer.spotify.com/dashboard → *Create app* (en Redirect URI pon `http://localhost:3000`).
  2. Copia `.env.example` como `.env` y llena `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET`. Reinicia.
- Spotify **no permite reproducir su audio en una página ajena**, así que cada canción de Spotify se reproduce con su equivalente de YouTube (se busca por artista y título, y se prefiere el de duración más parecida). Casi siempre es la correcta, pero no está garantizado.
- La playlist debe ser pública. Las que arma Spotify (como «Top 50») suelen rechazarse desde su API.

## Si alguien no oye o no lo oyen en la llamada

El audio va directo entre navegadores. Algunas redes (datos móviles, escuelas) lo impiden. Se arregla con un servidor TURN gratuito: pon `TURN_URL`, `TURN_USER` y `TURN_PASS` en `.env` (ver `.env.example`).

## Cosas que conviene saber

- **La música sale por la salida predeterminada de tu sistema.** Los navegadores no permiten mandar el audio de YouTube/SoundCloud a otro dispositivo. Lo que sí eliges en la sala es la salida de **las voces** (Chrome y Edge). Si quieres la música en los audífonos, ponlos como salida predeterminada en Windows.
- Con **parlantes**, tu micrófono puede captar la música. Con **audífonos** no.
- Algunos videos no permiten reproducirse fuera de YouTube. Si pasa, la sala avisa en la charla y salta al siguiente.
- La sincronía es de alrededor de 1 segundo: si alguien se desfasa más de 1.2 s se corrige solo.
- Usa **Chrome o Edge**. La llamada está pensada para grupos chicos (hasta unas 6 personas).
- Las salas viven en memoria: si el servidor se apaga o reinicia se pierden. Una sala vacía se borra a los 30 minutos.
- Las cuentas se guardan en `data/users.json` con las contraseñas cifradas. No compartas la carpeta `data`.
- YouTube y SoundCloud no ofrecen una API pública abierta para esto, así que se usan sus servicios no oficiales (la librería `youtubei.js` y el acceso web de SoundCloud). Si un día algo deja de buscar, `npm update youtubei.js` suele arreglarlo. Pegar un link directo de una canción tiene respaldo y casi siempre sigue funcionando.

## Luz de la Sala (programa de escritorio)

El código está en `luz-escritorio/LuzSala.cs`. Se compila con doble clic en `luz-escritorio/compilar.bat` (usa el compilador que ya trae Windows) y queda en `public/descargas/`. Escucha la salida de audio del sistema, nunca el micrófono, y toma la portada de los controles multimedia de Windows. No está firmado, así que Windows puede mostrar un aviso la primera vez.

## Vista previa del link

Al compartir la página o una sala, WhatsApp muestra una imagen con título y descripción. Los textos están al final de `server/index.js` (función `sendPage`) y el diseño en `vista-previa/plantilla.html`. Para rehacer las imágenes: `python vista-previa/generar.py`, y luego sube el número de `?v=1` en `sendPage` para que no se use la imagen vieja.

## Pruebas

```
npm run start:prueba      # servidor con datos inventados, sin internet
npm test                  # en otra terminal (usa el puerto 3111 con PORT=3111)
```

## Estructura

```
server/index.js      salas, cola, reproducción sincronizada, charla, señalización de voz
server/providers.js  detectar links, expandir playlists, buscar (YouTube, SoundCloud, Spotify)
server/letras.js     letra con tiempos (LRCLIB) o sin ellos (YouTube Music)
server/auth.js       cuentas
public/              la página (app.js, player.js, voice.js, luz.js, rueda.js, escena.js, styles.css)
```
