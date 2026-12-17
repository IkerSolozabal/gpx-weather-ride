# GPX Weather Ride

Carga una ruta GPX de ciclismo o carrera, elige la hora de salida y tu velocidad media (o ritmo), y mira en un mapa:

- **El viento en cada tramo**: en contra, a favor, lateral o calma, según el rumbo del tramo y la dirección del viento a la hora en que pasarás por él.
- **La hora de paso** por cada punto kilométrico.
- **La temperatura**, la sensación térmica, las rachas y la probabilidad de lluvia en cada punto.
- **Un perfil de altitud** relleno con el color del viento, con km y hora de paso en el eje.

Es una web estática: el GPX se procesa en el navegador y nunca se sube a ningún servidor. Opcionalmente, un pequeño servicio aparte lee [enlaces de Strava y Garmin Connect](#importar-desde-un-enlace); de momento, solo en preproducción. La meteo viene de [Open-Meteo](https://open-meteo.com/) (gratis, sin clave) y el mapa de [OpenStreetMap](https://www.openstreetmap.org/) con [Leaflet](https://leafletjs.com/).

| Entorno | Dominio | Rama | Dónde se ejecuta |
| --- | --- | --- | --- |
| Producción | `gpx.sogra.es` | `main` | GitHub Pages (workflow `pages.yml`) |
| Preproducción | `pre.gpx.sogra.es` | `develop` | Cloudflare Workers (workflow `pre.yml`) |

## Páginas

| Ruta | Qué es |
| --- | --- |
| `/` | Portada: explica la herramienta, cómo funciona y preguntas frecuentes. El botón **App** lleva a la aplicación. |
| `/app/` | La aplicación: subir el GPX, elegir salida y ritmo, mapa, perfil y tabla. |

Las dos comparten idioma (se guarda en el navegador), estilos base y configuración (`config.js`). Las rutas internas son relativas, así que funcionan igual en nginx, en GitHub Pages y en una subcarpeta.

## Cómo funciona

1. Se leen los puntos del GPX (`<trkpt>` o, si no hay, `<rtept>`) y se calcula la distancia acumulada.
2. Hora de paso según la pendiente (ver [Ritmo según la pendiente](#ritmo-según-la-pendiente)), más las paradas anteriores a cada punto.
3. Se toma un punto cada `ROUTE_SAMPLE_KM` km (2 por defecto) y se pide a Open-Meteo el pronóstico horario de todos ellos en una o pocas peticiones. Si el GPX trae altitud, se envía para corregir la temperatura.
4. Para cada tramo de `ROUTE_SEGMENT_M` metros se interpola la meteo a la hora de paso y se compara la dirección del viento con el rumbo del tramo:
   - **En contra**: el viento llega a menos de 45° del frente.
   - **A favor**: llega a más de 135° (por detrás).
   - **Lateral**: el resto, indicando si entra por la izquierda o la derecha.
   - **Calma**: menos de 5 km/h.

Los umbrales se cambian con variables de entorno.

Encima de los resultados, un **resumen en una línea** dice lo importante sin mirar la tabla: si sales o llegas de noche (con la hora de amanecer o anochecer de Open-Meteo), frío o calor según `TEMP_COMFORT_MIN`–`TEMP_COMFORT_MAX`, cómo sopla el viento (por ejemplo, en contra a la ida y a favor a la vuelta), rachas fuertes y desde qué hora y kilómetro es probable la lluvia. La lógica está en `web/js/lib/verdict.js`.

### Ritmo según la pendiente

El tiempo total no cambia (distancia ÷ media indicada); lo que cambia es cómo se reparte: más lento en las subidas y más rápido en las bajadas. El nivel se deduce de la propia ruta: quien hace la misma media en una ruta con más desnivel es más fuerte y sube más rápido.

- **Bici:** modelo de potencia (gravedad, rodadura y aire; CdA 0,4 m² y 85 kg con la bici). Se busca la potencia por kg con la que, en esta ruta, sale justo la media indicada. En las subidas se aprieta algo más (hasta +20 % al 10 %) y en las bajadas se limita a 45 km/h. En un puerto de 10 km al 7 %, entre una media de 22 y una de 26 km/h hay unos 11 minutos de diferencia; en 10 km llanos, menos de 2.
- **Carrera:** coste energético de correr en pendiente (Minetti et al., 2002), la base del «ritmo ajustado a la pendiente» de Strava.
- Si el GPX no trae altitud, se pide a la API de altitud de Open-Meteo (modelo de terreno de 90 m, mismo servidor que el pronóstico, así que no cambia la CSP): un punto cada 100 m, como mucho 500, en grupos de 100 (de 1 a 5 consultas). El desnivel aparece como «estimado» y la ruta se guarda en recientes ya con altitud. Sin conexión, velocidad constante. La lógica está en `web/js/lib/elevation.js`.
- **Viento (bici):** al calcular la meteo, cada tramo se recorre con el viento que hace al pasar por él: con el nivel ya deducido, de cara se va más lento y a favor más rápido, así que la llegada puede adelantarse o retrasarse respecto a la estimación sin viento. El viento del pronóstico es a 10 m de altura; a la altura del ciclista se toma un 65 %, y contra el viento se aprieta algo más (hasta +10 % con 20 km/h de cara). Con 10 km/h de cara, una media de 22 km/h en llano baja a unos 19. Si el viento cambia la llegada 5 minutos o más, el resumen lo dice. «¿Cuándo salgo?» compara sin este ajuste (ya penaliza el viento de cara por su cuenta). Corriendo no se aplica.

Las pendientes se miden cada 200 m para no sumar el ruido del GPS. La lógica está en `web/js/lib/pacing.js`.

## Importar desde un enlace

Además de subir un `.gpx`, se puede pegar un enlace de ruta. La app reconoce de qué plataforma es y pide el GPX al **servicio de importación** (`server/`, Node sin dependencias), porque el navegador no puede leer Strava ni Garmin directamente (CORS y credenciales). El GPX que devuelve sigue el mismo camino que un archivo.

| Enlace | Qué pasa |
| --- | --- |
| `strava.com/routes/…` | Se importa con la API oficial, tras pulsar **Conectar con Strava** |
| `strava.com/activities/…` | No se importa: la API no exporta actividades a GPX. Se explica cómo hacerlo a mano |
| `strava.app.link/…` | Se pide la dirección completa |
| `connect.garmin.com/…/course/…` y `…/activity/…` | Se reconoce. Solo se importa si hay una dirección configurada (ver abajo); si no, se explica cómo descargar el GPX |

Cuando la importación automática no es posible, la app enseña los pasos para descargar el GPX, un enlace a la ruta y un botón para elegir el archivo descargado.

### Limitaciones reales

**Strava**

- Hasta las rutas públicas exigen iniciar sesión, así que cada persona conecta su cuenta (OAuth, permisos `read` y `read_all`). No se usa un token común a propósito: los [términos de la API](https://www.strava.com/legal/api) no permiten enseñar a otros los datos de una cuenta.
- Crear la aplicación en Strava requiere una suscripción. Las nuevas empiezan en modo de **un solo usuario**: solo puede conectarse la cuenta que la creó. Ampliarlo se pide en su panel ([detalles](https://developers.strava.com/docs/getting-started/)).
- Límite por defecto: 200 peticiones cada 15 minutos y 2.000 al día para toda la aplicación.
- La API cambia de dirección a `https://api-v3.strava.com`, disponible desde el 4 de enero de 2027: se ajusta con `STRAVA_API_URL`.
- Antes de abrirlo al público hay que usar el botón oficial «Connect with Strava» que piden sus [normas de marca](https://developers.strava.com/guidelines/).

**Garmin Connect**

- No hay API pública para leer la ruta de un enlace (la Courses API es para empresas aprobadas) y su `robots.txt` excluye `/app/` y `/modern/`. Por eso **de fábrica no se consulta Garmin**.
- Si consigues una dirección autorizada que devuelva el GPX, ponla con `{id}` en `GARMIN_COURSE_GPX_URL` o `GARMIN_ACTIVITY_GPX_URL`. Si Garmin responde con un bloqueo o un inicio de sesión, se avisa y se ofrece la vía manual; no se intenta esquivar.

### Privacidad y seguridad

- El servicio no guarda ni registra enlaces, rutas ni tokens. La sesión de Strava va en una cookie cifrada y `HttpOnly`; **Desconectar** la borra y retira el permiso en Strava.
- Nunca pide la URL que llega del navegador: solo usa el identificador numérico, con destinos fijos.
- Solo acepta peticiones de la web indicada en `IMPORT_APP_URL`.

### Probarlo en local

`npm run dev` ya incluye el servicio en `/api/`; las variables `STRAVA_*` e `IMPORT_SESSION_SECRET` se leen del entorno (Strava admite `localhost` como vuelta). Para probarlo igual que en Cloudflare, copia `.dev.vars.example` como `.dev.vars` y ejecuta `ROUTE_IMPORT_URL=../api/ npm run dev:pre`.

### Llevarlo a producción

GitHub Pages no puede ejecutar el servicio, así que `gpx.sogra.es` sigue admitiendo solo archivos mientras `ROUTE_IMPORT_URL` esté vacía. Para activarlo: otro Worker con su propio subdominio (por ejemplo `api.gpx.sogra.es`), `IMPORT_APP_URL=https://gpx.sogra.es/app/`, `IMPORT_PUBLIC_URL=https://api.gpx.sogra.es/api/` y la variable del repositorio `ROUTE_IMPORT_URL` con esa misma dirección. Tiene que colgar de `sogra.es` para que el navegador envíe la cookie.

## Rutas recientes

Las 5 últimas rutas cargadas (desde un GPX, un enlace o la propia lista) se guardan en el `localStorage` del navegador y aparecen bajo la zona de carga, con distancia, desnivel y cuándo se usaron. Un clic la vuelve a abrir sin buscar el archivo; la × la quita de la lista. No se envían a ningún sitio y solo existen en ese navegador.

Cada ruta se guarda comprimida con el mismo formato que los enlaces compartidos, pero sin recortar los extremos y con 2 m de tolerancia (unos pocos KB por ruta). La lógica está en `web/js/lib/recent.js`.

## Recorrer en sentido contrario

Debajo del nombre de la ruta, el botón **Recorrer en sentido contrario** le da la vuelta al recorrido. Si ya habías calculado la meteo, se recalcula en el nuevo sentido, así que basta con pulsarlo para comparar en qué sentido tienes más viento a favor. Vuelve a pulsarlo para el sentido original.

## Más opciones

La app tiene un desplegable **Más opciones**, cerrado por defecto, con funciones para quien las quiera sin complicar el uso normal.

### Paradas

Cada parada lleva su **punto kilométrico** y sus **minutos**, y se pueden añadir tantas como haga falta (**+ Añadir parada**; la × la quita). Una parada retrasa las horas de paso a partir de su kilómetro, no antes, y el total parado aparece en la estimación bajo el formulario.

- Dependen de la ruta, así que no se guardan como ajuste: se vacían al cargar otra ruta.
- Al recorrer la ruta en sentido contrario siguen en el mismo sitio (su km se cuenta desde el otro extremo).
- Viajan en los enlaces compartidos.
- Al calcular la meteo, cada parada aparece en el mapa con su número; al pulsarla dice a qué hora llegas y a qué hora sales. En la imagen para compartir salen con el mismo número en el mapa y en una línea bajo el resumen («Paradas ① km 8 · 10:14 · 10 min …»).

La lógica está en `normalizeStops` y `paceProfile` (`web/js/lib/pacing.js`).

### Mejor momento para salir

Dos comparaciones con un solo botón, **Comparar**:

1. **Horas del día de salida:** entre «Desde» y «Hasta» (se recuerdan entre visitas), una salida cada `BEST_START_STEP_MIN` minutos (30 por defecto), sin las que ya han pasado.
2. **La misma hora, otros días:** la hora de salida del formulario ese día y los 6 siguientes (hasta donde llegue el pronóstico), para ver si te conviene más otro día a la misma hora.

Cada lista marca la mejor y muestra temperatura, % de viento en contra, lluvia y 🌙 si parte de la ruta va de noche. Todo sale de una sola consulta a Open-Meteo, con el ritmo por pendiente y las paradas; al pulsar una hora o un día se calcula su ruta.

Cada salida se puntúa así (menos es mejor):

| Factor | Cómo se mide | Vale 1 cuando… |
| --- | --- | --- |
| Viento | Viento de cara medio a lo largo de la ruta. El viento a favor resta solo una quinta parte: desempata, pero no compensa el de cara | 15 km/h de media en contra |
| Lluvia | Probabilidad media de lluvia | 40 % |
| Temperatura | Grados de sensación térmica fuera de `TEMP_COMFORT_MIN`–`TEMP_COMFORT_MAX` | 8 °C fuera del rango |
| Noche | Parte de la ruta antes del amanecer o después del anochecer | La mitad de la ruta |

Con «Qué evitar sobre todo» el factor elegido (viento, lluvia o temperatura) pesa 3 y los otros dos 0,5; «Un poco de todo» los pesa igual. La noche pesa siempre 1. Así, con «Viento en contra», una salida con 0 % en contra gana a otra con 30 % en contra aunque esta tenga mucho viento a favor el resto del camino. Toda la franja se pide a Open-Meteo en una sola consulta y las salidas se calculan en el navegador; al elegir una hora, su ruta se pinta sin volver a consultar la API. La lógica está en `web/js/lib/beststart.js`.

## Compartir

Debajo de «Ver la meteo de la ruta», en cuanto hay una ruta cargada, una fila **Compartir: Enlace · Imagen · GPX** reúne las tres formas de compartir (la imagen y el GPX se activan al calcular la meteo). **Enlace** genera un enlace del tipo `https://gpx.sogra.es/app/#r=…` que contiene la ruta, el nombre, la hora de salida, el deporte, la velocidad y las paradas. No hay servidor ni base de datos:

- La ruta se simplifica (Douglas-Peucker, unos 5 m de tolerancia en planta y 10 m en altitud, para no perder los puertos), se codifica como polilínea con altitudes y se comprime (deflate + base64url). Una ruta de 70 km ocupa unos 1,7 KB; si el enlace pasa de 7.000 caracteres, se simplifica más.
- Todo va detrás de `#`, que el navegador no envía a ningún servidor: ni GitHub ni nadie ve la ruta.
- Siempre se quitan los primeros y últimos 500 m para no revelar dónde vive quien comparte (salvo en rutas de menos de 2 km).
- Quien abre el enlace ve la ruta y el pronóstico actualizado en ese momento. Si la hora de salida ya pasó, se pone la próxima hora.

La lógica está en `web/js/lib/share.js`.

### Imagen y GPX

En la misma fila de compartir. Necesitan haber calculado la meteo de la ruta; hasta entonces están desactivados.

- **Imagen**: un PNG vertical de 1080×1350 (el formato de las historias y de WhatsApp) con cinco zonas: cabecera con las cifras (fecha, distancia, desnivel, salida y llegada, temperatura, viento, lluvia y reparto del viento), el resumen en frases que se ve en la app (hasta tres líneas), las paradas previstas (si las hay), mapa con la ruta coloreada y los puntos kilométricos, perfil, y horas de paso con temperatura y viento. En el móvil abre el menú de compartir del sistema; en el ordenador se descarga. Se dibuja en el navegador (`web/js/ui/export-image.js`); el fondo del mapa usa las mismas teselas que la app, que deben permitir CORS (OpenStreetMap lo permite). Si no se pueden cargar, la imagen sale con la ruta sobre fondo liso.
- **GPX** (con avisos): el track y un waypoint en cada punto kilométrico con la hora de paso, la temperatura, el viento, las rachas y la lluvia. Los puntos con lluvia ≥ 50 %, rachas ≥ 45 km/h o viento en contra ≥ 20 km/h llevan «!» y el símbolo de peligro, para verlos en el Garmin o el Wahoo (`web/js/lib/gpx-export.js`).

## App instalable (PWA)

La web se puede instalar como app: en Android y en Chrome o Edge del ordenador aparece el botón **Instalar** (o el icono de la barra de direcciones), y en iPhone se hace desde Safari con Compartir → «Añadir a pantalla de inicio». Se abre directamente en `/app/` a pantalla completa.

El service worker (`web/sw.js`) guarda:

| Qué | Estrategia | Sin conexión |
| --- | --- | --- |
| HTML, JS, CSS, Leaflet y fuentes | Primero la red (siempre la última versión) | Se sirve la copia guardada |
| Pronóstico de Open-Meteo | Primero la red | La última respuesta para esa ruta y día (hasta 30) |
| Teselas del mapa | Primero la caché | Las zonas ya vistas (hasta 600 teselas) |

Así, sin conexión se abren la portada, la app y las **rutas recientes**, y se puede volver a ver la última meteo consultada de cada una.

### Abrir un GPX desde «Compartir» (Android)

Con la app instalada en Android, GPX Weather Ride aparece en el menú **Compartir** del sistema. Desde Strava, Garmin Connect, Komoot o el gestor de archivos se comparte el `.gpx` y la ruta se abre directamente en la app, sin cuentas ni servidor:

1. El manifiesto declara un `share_target` que envía el archivo por POST a `app/?share-target`.
2. El service worker lo intercepta (GitHub Pages no admite POST), lo guarda en la caché `gwr-share` y redirige a `app/?shared`.
3. La app lo lee de la caché, lo borra y lo carga como si se hubiera arrastrado.

En iPhone no existe este menú: se sigue subiendo el archivo. En el ordenador, con la app instalada en Chrome o Edge, un `.gpx` se puede abrir con doble clic o «Abrir con» (`file_handlers` del manifiesto y `launchQueue` en la app). Para probarlo en local hay que registrar el service worker a mano, porque en desarrollo no se registra.

- En desarrollo (`npm run dev`, `appEnv: 'dev'`) no se registra, para no servir archivos antiguos.
- Al añadir un archivo a `web/` hay que añadirlo a `PRECACHE` en `web/sw.js`; `test/pwa.test.js` falla si falta.
- La CSP incluye el origen de las teselas en `connect-src` porque las descarga el service worker.

## Estructura

```
web/                    La web que se sirve (HTML, CSS y módulos JS, sin compilación)
├── index.html          Portada (/): qué es, cómo funciona, preguntas frecuentes y botón «App»
├── app/index.html      La aplicación (/app/)
├── 404.html            Página de error
├── sw.js               Service worker: app instalable y uso sin conexión
├── manifest.webmanifest Manifiesto de la app instalable (iconos en icons/)
├── config.js           Configuración para desarrollo (en Docker se genera al arrancar)
├── css/
│   ├── base.css        Tipografías, colores, modo oscuro y colores del viento (común)
│   ├── landing.css     Portada y 404
│   └── app.css         Aplicación
└── js/
    ├── landing.js      Portada: idioma, aviso de pre y créditos
    ├── app.js          Aplicación: arranque y formulario
    ├── config.js       Valores por defecto de la configuración
    ├── i18n.js         Textos en español e inglés (portada y app)
    ├── lib/            Lógica pura y testeada: GPX, geometría, tiempos, meteo, viento, plan
    └── ui/             Mapa (Leaflet), perfil (SVG) y formato
server/                 Servicio que convierte enlaces de Strava y Garmin en GPX (worker.js: entrada en Cloudflare)
wrangler.jsonc          Preproducción en Cloudflare Workers
test/                   Tests con node --test (sin dependencias)
scripts/                Servidor de desarrollo y generador de la web estática (GitHub Pages)
docker/                 Plantilla de nginx y scripts que generan config.js al arrancar
deploy/                 Ejemplo de Caddyfile para el proxy inverso
compose.yml             Producción y preproducción
compose.build.yml       Variante para compilar la imagen en la propia VM
```

## Desarrollo local

Requisitos: Node.js 20 o superior.

```bash
npm install     # Leaflet y las fuentes (opcional: sin esto se usan unpkg y las fuentes del sistema)
npm run dev     # portada en http://localhost:5173 y app en http://localhost:5173/app/
npm test
npm run build   # genera dist/, la misma web que se publica en GitHub Pages
```

No hay paso de compilación: editas `web/` y recargas. Para probar otra configuración en local, edita `web/config.js` (por ejemplo `appEnv: 'pre'` muestra el aviso de preproducción).

## Flujo de ramas

1. Trabaja en una rama a partir de `develop` (`feat/...`, `fix/...`) y abre un PR hacia `develop`.
2. Al fusionar en `develop`, el workflow **Preproducción (Cloudflare Workers)** pasa los tests y publica la web y el servicio de importación.
3. Revísalo en `pre.gpx.sogra.es`.
4. Cuando esté bien, PR de `develop` a `main`. Al fusionar, el workflow **Producción (GitHub Pages)** pasa los tests y publica la web en `gpx.sogra.es`.

Cada imagen de Docker se publica también con la etiqueta `sha-<commit>`, para volver a una versión anterior fijando `PRE_IMAGE` en `.env`. La versión desplegada (rama@commit) aparece al pie de la página.

## Producción en GitHub Pages

La web es estática, así que producción se sirve gratis desde GitHub Pages. `scripts/build-static.mjs` genera `dist/` con Leaflet, las fuentes y un `config.js` hecho con las mismas variables que usa Docker.

### Configurar una vez

1. **Activar Pages:** Settings → Pages → *Build and deployment* → Source: **GitHub Actions**.
2. **Dominio propio:** en esa misma pantalla, *Custom domain*: `gpx.sogra.es` → Save. Cuando GitHub emita el certificado, marca **Enforce HTTPS**.
3. **DNS:** registro `CNAME` de `gpx` → `ikersolozabal.github.io` (en Cloudflare, en modo **DNS only**, nube gris, hasta que el certificado esté emitido).
4. **Recomendado:** verificar el dominio en tu perfil (Settings → Pages → *Add a domain*) para que nadie más pueda usar `gpx.sogra.es` en otro repo.
5. **Primera publicación:** Actions → *Producción (GitHub Pages)* → *Run workflow* en `main`, o haz merge de un PR a `main`.

GitHub Pages en repositorios privados necesita un plan de pago; con el plan gratuito el repositorio tiene que ser público.

### Configuración de producción

Ya no hay `.env.pro`: se usan las **variables del repositorio** (Settings → Secrets and variables → Actions → pestaña *Variables*), con los mismos nombres que [`.env.pro.example`](.env.pro.example), por ejemplo `BIKE_SPEED_KMH=27`. Un cambio de variable se aplica en la siguiente publicación (merge a `main` o *Run workflow*).

Diferencias con Docker: GitHub Pages no permite cabeceras HTTP propias, así que la CSP va como `<meta>` en el HTML, y la no indexación de pre no aplica.

### Buscadores

El build de producción añade `canonical`, Open Graph con URLs absolutas, `sitemap.xml` y la línea `Sitemap:` en `robots.txt`. La página lleva datos estructurados (`WebApplication`) y un texto con preguntas frecuentes que Google puede leer. Pre nunca se indexa.

Para darla de alta en Google: [Search Console](https://search.google.com/search-console) → Añadir propiedad → *Dominio* `gpx.sogra.es` → verificar con el registro TXT en el DNS → Sitemaps → `https://gpx.sogra.es/sitemap.xml`.

### Plan B: producción en Docker

La CI sigue publicando la imagen `:latest` desde `main`. Si algún día quieres volver a servir producción desde la VM, levanta el servicio `web` de `compose.yml` y apunta `gpx.sogra.es` al puerto 8080.

## Preproducción en Cloudflare Workers

Cloudflare sirve `dist/` y ejecuta el servicio de importación en `/api/`, en el plan gratuito y sin servidor propio. No toca `gpx.sogra.es`. La configuración está en `wrangler.jsonc`. GitHub Pages no sirve para `pre`: solo admite un dominio por repositorio y no ejecuta código.

### Configurar una vez

1. **DNS:** en Cloudflare, borra cualquier registro de `pre.gpx.sogra.es`. Al publicar, Cloudflare crea el registro y el certificado; si existe un `CNAME`, la publicación falla.
2. **Token de Cloudflare:** [API tokens](https://dash.cloudflare.com/?to=/:account/api-tokens) → *Create Token* → **Edit Cloudflare Workers**, limitado a tu cuenta y a la zona `sogra.es`.
3. **Secretos en GitHub** (Settings → Secrets and variables → Actions → *Secrets*):

   | Secreto | Valor |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | El token del paso 2 |
   | `CLOUDFLARE_ACCOUNT_ID` | El identificador de tu cuenta de Cloudflare |
   | `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Opcionales. De <https://www.strava.com/settings/api>, con *Authorization Callback Domain* `pre.gpx.sogra.es` |
   | `IMPORT_SESSION_SECRET` | Obligatorio con Strava. Cifra la cookie de sesión: 32 caracteres aleatorios o más |

4. **Publicar:** merge en `develop`, o Actions → *Preproducción (Cloudflare Workers)* → *Run workflow* en `develop`.

Sin los secretos de Cloudflare, el workflow pasa las pruebas y no publica. Sin los de Strava, `pre` funciona y avisa de que esa importación no está disponible. Para cambiar un secreto, actualízalo en GitHub y vuelve a lanzar el workflow.

### Probar enlaces de Strava y Garmin en pre

| Caso | Resultado esperado |
| --- | --- |
| `https://pre.gpx.sogra.es/api/status` | `{"strava":{"enabled":true,"connected":false}}` |
| Subir un `.gpx`, arrastrarlo, abrir uno reciente | Igual que siempre |
| Ruta de Strava sin conectar | Pide conectar y, al volver, importa sola ese enlace |
| Ruta propia pública y ruta propia privada | Se importan con nombre, distancia y desnivel |
| Ruta privada de otra persona o borrada | «No encuentra» o «no te deja ver», con la vía manual |
| Cancelar en la pantalla de Strava, o desmarcar los permisos | Aviso de que falta el permiso |
| Cuenta de Strava distinta de la que creó la aplicación | Strava la rechaza mientras esté en modo de un solo usuario |
| Desconectar, o retirar el permiso desde Strava | El siguiente enlace vuelve a pedir conectar |
| Actividad de Strava, enlace corto, otra web, texto suelto | Un aviso distinto en cada caso |
| Ruta y actividad de Garmin | Pasos para descargar el GPX y botón para elegirlo |
| Sin conexión | Error al importar; las rutas recientes siguen abriéndose |
| Ruta importada: meteo, sentido contrario, compartir, imagen | Igual que con un archivo |

## Alternativa: preproducción en una VM Linux

Con Docker se sirve solo la web, sin el servicio de importación de enlaces.

### 1. Preparar la VM (una vez)

- Docker Engine con el plugin Compose v2 (2.24 o superior).
- DNS: registro `A` de `pre.gpx.sogra.es` hacia tu IP pública.

### 2. Descargar la configuración

```bash
git clone -b develop https://github.com/IkerSolozabal/gpx-weather-ride.git /opt/gpx-weather-ride
cd /opt/gpx-weather-ride
cp .env.example .env            # puertos e imágenes
cp .env.pre.example .env.pre    # configuración de preproducción
```

En la VM solo hacen falta `compose.yml` y los `.env`: el código va dentro de la imagen.

Si el proxy inverso está en otra máquina (por ejemplo, el Synology), pon `PRE_BIND=0.0.0.0` en `.env` para que pueda llegar al puerto, y limita ese puerto en el cortafuegos de la VM a la IP del proxy.

### 3. Acceso a las imágenes de GHCR

Las imágenes se publican en `ghcr.io/ikersolozabal/gpx-weather-ride`. Elige una opción:

- **Hacer público el paquete** (lo más sencillo): GitHub → tu perfil → Packages → `gpx-weather-ride` → Package settings → Change visibility → Public.
- **Mantenerlo privado** e iniciar sesión en la VM con un token personal (classic) con permiso `read:packages`:
  ```bash
  echo <TOKEN> | docker login ghcr.io -u IkerSolozabal --password-stdin
  ```

### 4. Arrancar y actualizar

```bash
docker compose pull web-pre
docker compose up -d web-pre
docker compose ps                 # debe salir "healthy"
curl -s localhost:8081/healthz    # ok
```

Para actualizar tras un merge en `develop`, repite `pull` y `up -d`.

### 5. Proxy inverso con HTTPS

- **Synology (DSM):** Panel de control → Portal de inicio de sesión → Avanzado → Proxy inverso. Origen `HTTPS` · `pre.gpx.sogra.es` · `443` → destino `HTTP` · IP de la VM · `8081`. Asigna el certificado de Let's Encrypt de `pre.gpx.sogra.es`. Recomendado: un perfil de control de acceso que solo permita tu IP.
- **Caddy en la VM:** copia `deploy/Caddyfile.example` a `/etc/caddy/Caddyfile` y ejecuta `sudo systemctl reload caddy`.

### Alternativa: compilar en la VM sin GHCR

```bash
git clone -b develop https://github.com/IkerSolozabal/gpx-weather-ride.git /opt/gpx-pre
cd /opt/gpx-pre && cp .env.example .env && cp .env.pre.example .env.pre
docker compose -f compose.yml -f compose.build.yml up -d --build web-pre

# Actualizar
git pull && docker compose -f compose.yml -f compose.build.yml up -d --build web-pre
```

## Configuración de producción

Ya no hay `.env.pro`: se usan las **variables del repositorio** (Settings → Secrets and variables → Actions → pestaña *Variables*), con los mismos nombres que [`.env.pro.example`](.env.pro.example), por ejemplo `BIKE_SPEED_KMH=27`. Un cambio de variable se aplica en la siguiente publicación (merge a `main` o *Run workflow*).

Diferencias con Docker: GitHub Pages no permite cabeceras HTTP propias, así que la CSP va como `<meta>` en el HTML, y la no indexación de pre no aplica porque pre sigue en la VM.

### Buscadores

El build de producción añade `canonical`, Open Graph con URLs absolutas, `sitemap.xml` y la línea `Sitemap:` en `robots.txt`. La página lleva datos estructurados (`WebApplication`) y un texto con preguntas frecuentes que Google puede leer. Pre nunca se indexa.

Para darla de alta en Google: [Search Console](https://search.google.com/search-console) → Añadir propiedad → *Dominio* `gpx.sogra.es` → verificar con el registro TXT en el DNS → Sitemaps → `https://gpx.sogra.es/sitemap.xml`.

### Plan B: producción en Docker

La CI sigue publicando la imagen `:latest` desde `main`. Si algún día quieres volver a servir producción desde la VM, levanta el servicio `web` de `compose.yml` y apunta `gpx.sogra.es` al puerto 8080.

## Preproducción en la VM Linux

### 1. Preparar la VM (una vez)

- Docker Engine con el plugin Compose v2 (2.24 o superior).
- DNS: registros `A` de `gpx.sogra.es` y `pre.gpx.sogra.es` hacia la IP pública de la VM.
- Puertos 80 y 443 abiertos hacia la VM. Los contenedores solo escuchan en `127.0.0.1:8080` y `127.0.0.1:8081`.

### 2. Descargar la configuración

```bash
git clone https://github.com/IkerSolozabal/gpx-weather-ride.git /opt/gpx-weather-ride
cd /opt/gpx-weather-ride
cp .env.example .env            # puertos e imágenes
cp .env.pro.example .env.pro    # configuración de producción
cp .env.pre.example .env.pre    # configuración de preproducción
```

En la VM solo hacen falta `compose.yml` y los `.env`: el código va dentro de la imagen.

### 3. Acceso a las imágenes de GHCR

Las imágenes se publican en `ghcr.io/ikersolozabal/gpx-weather-ride`. Elige una opción:

- **Hacer público el paquete** (lo más sencillo): GitHub → tu perfil → Packages → `gpx-weather-ride` → Package settings → Change visibility → Public.
- **Mantenerlo privado** e iniciar sesión en la VM con un token personal (classic) con permiso `read:packages`:
  ```bash
  echo <TOKEN> | docker login ghcr.io -u IkerSolozabal --password-stdin
  ```

### 4. Arrancar

```bash
docker compose pull
docker compose up -d
docker compose ps        # los dos servicios deben estar "healthy"
curl -s localhost:8080/config.js
```

### 5. Proxy inverso con HTTPS

La forma más simple es [Caddy](https://caddyserver.com/docs/install), que obtiene y renueva los certificados de Let's Encrypt solo. Copia `deploy/Caddyfile.example` a `/etc/caddy/Caddyfile` y ejecuta `sudo systemctl reload caddy`. El ejemplo incluye, comentado, cómo restringir `pre` a tu IP o con contraseña.

Si ya tienes nginx o Traefik en la VM, basta con dirigir `gpx.sogra.es` a `127.0.0.1:8080` y `pre.gpx.sogra.es` a `127.0.0.1:8081`.

### Alternativa: compilar en la VM sin GHCR

```bash
# Producción, desde un clon en la rama main
git clone -b main https://github.com/IkerSolozabal/gpx-weather-ride.git /opt/gpx-pro
cd /opt/gpx-pro && cp .env.example .env && cp .env.pro.example .env.pro
docker compose -f compose.yml -f compose.build.yml up -d --build web

# Preproducción, desde otro clon en la rama develop
git clone -b develop https://github.com/IkerSolozabal/gpx-weather-ride.git /opt/gpx-pre
cd /opt/gpx-pre && cp .env.example .env && cp .env.pre.example .env.pre
docker compose -f compose.yml -f compose.build.yml up -d --build web-pre

# Actualizar
git pull && docker compose -f compose.yml -f compose.build.yml up -d --build web   # o web-pre
```

## Configuración

Todo lo que puede cambiar va en variables de entorno. En Docker (pre) se leen al **arrancar** el contenedor: tras editar `.env.pre` basta con `docker compose up -d web-pre`, sin reconstruir la imagen. En GitHub Pages (pro) se leen de las variables del repositorio al publicar. El script `docker/entrypoint/40-app-config.sh` las convierte en `/config.js`, que lee el navegador.

La lista completa, con sus valores por defecto, está comentada en [`.env.pro.example`](.env.pro.example). En resumen:

| Grupo | Variables |
| --- | --- |
| General | `APP_NAME`, `APP_DEFAULT_LANG`, `ROBOTS_INDEX`, `NEWS_ENABLED` |
| Meteo | `WEATHER_API_URL`, `WEATHER_API_KEY`, `WEATHER_MODELS`, `WEATHER_FORECAST_DAYS` |
| Mapa | `MAP_TILE_URL`, `MAP_TILE_ATTRIBUTION`, `MAP_MAX_ZOOM` |
| Cálculo | `ROUTE_SAMPLE_KM`, `ROUTE_MAX_SAMPLES`, `ROUTE_SEGMENT_M`, `GPX_MAX_FILE_MB` |
| Importar enlaces | `ROUTE_IMPORT_URL` (vacío = solo archivos). Las del servicio están en [`.dev.vars.example`](.dev.vars.example) |
| Formulario | `DEFAULT_SPORT`, `BIKE_SPEED_KMH`, `RUN_PACE`, `BIKE_MARKER_KM`, `RUN_MARKER_KM` |
| Mejor momento para salir | `BEST_START_STEP_MIN`, `TEMP_COMFORT_MIN`, `TEMP_COMFORT_MAX` |
| Viento | `WIND_CALM_KMH`, `WIND_HEAD_ANGLE`, `WIND_TAIL_ANGLE` |
| Seguridad | `CSP_EXTRA_CONNECT` |
| Solo GitHub Pages | `SITE_URL` (por defecto `https://gpx.sogra.es`, para canonical y sitemap), `PAGES_CNAME` (opcional, escribe el archivo `CNAME`) |
| Compose (`.env`) | `PRO_BIND`, `PRO_PORT`, `PRE_BIND`, `PRE_PORT`, `PRO_IMAGE`, `PRE_IMAGE` |

`APP_ENV` lo fija `compose.yml` (`pro` o `pre`). En `pre` se muestra una franja de aviso, el título lleva "(pre)" y la web no se indexa (`X-Robots-Tag` y `robots.txt`).

> `WEATHER_API_KEY` llega al navegador, así que cualquiera puede verla. Solo hace falta con un plan de pago de Open-Meteo; para eso conviene añadir más adelante un pequeño proxy en el servidor.

## Límites conocidos

- **Ritmo por pendiente:** es un modelo; no sabe del viento, del firme ni de cuánto frenas en cada curva. Las constantes están en `web/js/lib/pacing.js`.
- **Open-Meteo gratuito:** uso no comercial y unas 10.000 consultas al día. Cada cálculo de ruta hace de 1 a 3 consultas.
- **Pronóstico:** hasta 16 días. Más allá de 3 a 5 días, el viento por tramos es orientativo.
- **Zona horaria:** las horas se muestran en la zona horaria del navegador.
- **Teselas de OpenStreetMap:** pensadas para uso moderado. Con mucho tráfico, cambia `MAP_TILE_URL` a otro proveedor.

## Ideas para siguientes versiones

- Importar desde Ride with GPS o Komoot.

## Licencia

[MIT](LICENSE).
