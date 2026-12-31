# Immich en WSL2 con Pinokio, sin Docker

Lanzador de [Pinokio](https://pinokio.co) que instala y ejecuta [Immich](https://github.com/immich-app/immich) en Windows usando WSL2. No necesita Docker Desktop ni el motor de Docker.

## Cómo funciona

- Usa una distribución WSL que ya tengas (Ubuntu 24.04 o Debian 12, o posterior) para ahorrar espacio. Si no tienes ninguna, o lo prefieres, crea una propia, `immich-pinokio`.
- Descarga los binarios oficiales que publica Immich (servidor, reconocimiento y PostgreSQL 19 con VectorChord) y los ejecuta directamente como procesos de Linux, aislados con `bubblewrap`. Immich solo los publica como imágenes de contenedor, así que se descargan de ahí y se extraen, sin compilar nada.
- La cola de trabajos usa el Redis de Ubuntu.
- Pinokio instala, importa tu Immich de Docker, inicia, detiene y actualiza.

## Instalar

Necesitas Windows 10 u 11 de 64 bits, 6 GB de RAM o más, y unos 10 GB libres además de tus fotos.

1. En Pinokio, abre **Discover → Download from URL**, pega la dirección de este repositorio y pulsa **Install**.

   <img src="docs/img/descargar-en-pinokio.png" alt="Pinokio muestra Immich (WSL2, sin Docker) y el botón Install" width="520">

2. Pulsa **Instalar** y elige la distribución WSL. Si falta WSL2, Windows pedirá permiso para instalarlo; después reinicia y vuelve a pulsar **Instalar**.

   <img src="docs/img/elegir-distribucion.png" alt="Pregunta ¿Dónde instalo Immich? con Ubuntu-24.04 elegida" width="520">

   La descarga tarda varios minutos y el terminal va mostrando por dónde va.

   <img src="docs/img/instalando.png" alt="Terminal de Pinokio descargando PostgreSQL y el servidor de Immich" width="760">

3. Pulsa **Importar o empezar de cero**. Primero revisa cómo está montado Immich en Docker, te lo muestra y pregunta qué quieres hacer. Hasta que contestes no cambia nada.

   <img src="docs/img/importar-o-empezar.png" alt="Resumen del Immich encontrado en Docker y la opción de importarlo" width="520">

   Si importas, espera a que aparezca `IMPORTACIÓN TERMINADA`.

   <img src="docs/img/importacion-terminada.png" alt="Terminal con el mensaje IMPORTACIÓN TERMINADA y el menú con el botón Iniciar" width="760">

4. Pulsa **Iniciar** y, cuando aparezca en el menú, **Abrir Immich**.

   <img src="docs/img/immich-en-marcha.png" alt="Immich en marcha, con Abrir Immich, Terminal y Detener en el menú" width="760">

   Tras importar, tus fotos aparecen como estaban en Docker, con sus lugares y la búsqueda.

   <img src="docs/img/biblioteca-importada.jpg" alt="Immich después de la importación, con las fotos de la ciudad de Burgos" width="760">

La primera vez que uses la búsqueda o las caras se descargan los modelos de IA que falten (hasta 2,5 GB). Si esa descarga se corta, detén e inicia Immich.

## Compartir una distribución WSL con otras aplicaciones

Immich se instala en `/opt/immich` y guarda sus datos en `/var/lib/immich`. Si faltan, añade los paquetes `bubblewrap`, `redis-server`, `python3`, `curl`, `ca-certificates` y `procps` de Ubuntu. No cambia `/etc/wsl.conf`, no reinicia la distribución y no toca un Redis que ya estuviera instalado. Usa los puertos 12283, 15432, 16379 y 13003, y avisa si alguno está ocupado.

**No ejecutes `wsl --unregister` sobre esa distribución**: borraría la base de datos de Immich además de la otra aplicación. Si la otra aplicación crea y gestiona ella misma la distribución, desinstalarla puede tener el mismo efecto; en ese caso es más seguro crear una propia.

## Importar desde Docker

Conserva usuarios, contraseñas, álbumes, caras, fotos y vídeos. Necesitas la versión 1.133 o posterior de Immich y Docker Desktop abierto. Si la base de datos aún tiene la extensión pgvecto.rs, [quítala antes](#preparar-la-base-de-datos-quitar-pgvectors).

| Qué tenías en Docker | Qué hace |
| --- | --- |
| Fotos en una carpeta de Windows, como `D:\immich\library` | Se siguen usando ahí, sin copiarlas |
| Fotos en un volumen de Docker | Se copian y se cuenta que no falte ninguna |
| Base de datos | Se copia siempre, y se comprueba con una muestra que corresponde a las fotos |
| Modelos de IA | Se copian, para no descargarlos otra vez |
| Bibliotecas externas | Las carpetas de Windows se siguen usando; los volúmenes se copian |
| Puerto, zona horaria y aceleración | Pasan a `config.env` |

El Immich de Docker queda parado y sin arranque automático. Sus volúmenes no se borran. Si la importación falla, vuelve a arrancar solo.

- **Si las fotos están en una carpeta de Windows, los dos Immich comparten esa carpeta. No los tengas abiertos a la vez.** Para volver a Docker, detén este y ejecuta `docker update --restart=always immich_server` y `docker start immich_server`. Lo que hayas subido entretanto no aparecerá allí.
- Solo importa si el Immich nuevo no tiene usuarios. Nunca reemplaza datos.
- Si tienes varios contenedores de Immich, indica cuáles en las variables `IMMICH_DOCKER_SERVER` y `IMMICH_DOCKER_DATABASE`.
- Cuando todo esté comprobado, puedes ejecutar `docker compose down` en la carpeta de tu instalación antigua. **No añadas `-v`**, que borra la base de datos antigua, hasta tener una copia de seguridad.

Una biblioteca nueva solo puede empezar en una carpeta vacía, para no mezclarse con fotos de otro Immich.

### Preparar la base de datos: quitar pgvecto.rs

Si el lanzador dice «Su base de datos aún usa pgvecto.rs», la extensión antigua `vectors` sigue instalada en la base de datos de Docker. Puede ocurrir aunque Immich ya use su sustituta, VectorChord, porque la imagen `ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0` incluye las dos. Aquí se usa PostgreSQL 19 sin pgvecto.rs, así que hay que quitarla antes de importar.

<img src="docs/img/aviso-pgvecto.png" alt="Aviso de que no se puede importar porque la base de datos aún usa pgvecto.rs" width="520">

**1. Comprueba qué imagen usa la base de datos**

```powershell
docker inspect -f "{{.Config.Image}}" immich_postgres
```

- `ghcr.io/immich-app/postgres:…`: sigue con el paso 2.
- `tensorchord/pgvecto-rs:…`: primero [migra a VectorChord](https://docs.immich.app/install/upgrading#migrating-to-vectorchord), arranca Immich y espera a que termine de rehacer los índices `clip_index` y `face_index`. Después sigue con el paso 2.

No pongas una imagen de PostgreSQL 19 sobre los datos de la 14: no arrancará. La importación ya hace ese cambio de versión.

**2. Quita la extensión**

Ejecuta las órdenes en PowerShell, una a una, y sigue solo si la anterior termina sin errores. Suponen los nombres habituales: contenedores `immich_server` e `immich_postgres`, usuario `postgres` y base de datos `immich`. Si cambiaste `DB_USERNAME` o `DB_DATABASE_NAME` en tu `.env`, usa tus valores.

Detén Immich, sin detener la base de datos:

```powershell
docker stop immich_server
```

Haz una copia de la base de datos y guárdala en la carpeta actual:

```powershell
docker exec immich_postgres pg_dump -U postgres -d immich -Fc -f /tmp/antes-de-quitar-vectors.dump
docker cp immich_postgres:/tmp/antes-de-quitar-vectors.dump .
```

Elimina la extensión y su esquema. Solo se puede deshacer restaurando la copia:

```powershell
docker exec immich_postgres psql -U postgres -d immich -v ON_ERROR_STOP=1 -c "DROP EXTENSION vectors" -c "DROP SCHEMA IF EXISTS vectors" -c "ALTER DATABASE immich SET search_path = public"
```

Si responde que otros objetos dependen de la extensión, **no añadas `CASCADE`**, que podría borrar datos: la migración a VectorChord no ha terminado. Vuelve al paso 1.

**3. Comprueba e importa**

Arranca Immich y prueba la búsqueda:

```powershell
docker start immich_server
```

Si funciona, vuelve a Pinokio y pulsa **Lo arreglo y vuelvo a revisar**.

Guarda la copia hasta comprobar la importación. Como incluye pgvecto.rs, solo se puede restaurar en una imagen que también lo tenga, como la `…-pgvectors0.2.0` de arriba.

## Usarlo desde el móvil

Al iniciar, el terminal muestra la dirección para la aplicación móvil, por ejemplo `http://192.168.1.20:2283`. La primera vez, Windows preguntará si permites el acceso a la red: acepta para redes privadas. Si no quieres abrirlo a tu red, pon `LAN_ACCESS=no`.

## Dónde están los datos

| Qué | Dónde |
| --- | --- |
| Fotos y vídeos | La carpeta de `UPLOAD_LOCATION`, por ejemplo `D:\immich\library`. Si está vacío, `\\wsl.localhost\<distribución>\var\lib\immich\library` |
| Base de datos | `\\wsl.localhost\<distribución>\var\lib\immich\postgres` |
| Copias de la base de datos | La carpeta `backups` junto a las fotos |
| Registros | `\\wsl.localhost\<distribución>\var\lib\immich\logs` |

`<distribución>` es la que elegiste al instalar; está en `WSL_DISTRO`, en **Configuración**. Mira estas carpetas, pero no cambies nada en ellas a mano.

**Quitar programas** libera unos 4 GB y conserva las fotos y la base de datos. Borrar la aplicación en Pinokio tampoco borra tus datos: al reinstalarla en la misma distribución se recuperan junto con la configuración.

Haz copias de seguridad de la carpeta de fotos además de la base de datos: una sin la otra no basta. Para eso está [Fotos y discos](#copiar-las-fotos-o-cambiarlas-de-disco).

## Copiar las fotos o cambiarlas de disco

Con Immich detenido, abre **Fotos y discos** en el menú. Cada opción muestra los discos conectados, su espacio libre y las copias que encuentra, y pregunta antes de hacer nada.

| Opción | Qué hace |
| --- | --- |
| **Copiar a otro disco** | Copia toda la carpeta de fotos, por ejemplo a `E:\Immich-copia`. Si la repites, solo copia lo nuevo y lo que haya cambiado |
| **Restaurar una copia** | Copia las fotos de vuelta, a la carpeta de siempre o a otra, y Immich pasa a usarla |
| **Cambiar la carpeta de fotos** | Copia las fotos a la carpeta nueva y la usa desde entonces, o usa una carpeta que ya las tenga |

**Si conectas los dos discos a la vez**, basta con **Cambiar la carpeta de fotos**.

**Si vas a sustituir un disco por otro:**

1. Pulsa **Copiar base de datos** y después **Copiar a otro disco**, a un disco externo. La copia de la base de datos va dentro.
2. Apaga el PC, cambia el disco y dale una letra en Windows.
3. Conecta el disco externo, pulsa **Restaurar una copia** y elige dónde. Puede ser la carpeta de siempre, si el disco nuevo tiene la misma letra.
4. Pulsa **Iniciar** y comprueba tus fotos antes de borrar nada.

Ten en cuenta:

- **Nunca se borran fotos**, ni las originales ni las de la copia. Por eso, lo que borres en Immich sigue en la copia.
- Si se corta, repite la misma opción: sigue por donde iba. Immich no arranca con una restauración a medias. Si no puedes terminarla, borra `immich-copia.json` de esa carpeta y arrancará con lo que haya.
- Antes de cambiar de carpeta se comprueba que contiene las fotos de tu base de datos. La copia se verifica por número y tamaño de los archivos.
- La base de datos en uso está dentro de WSL. Si también cambias el disco de Windows, restáurala desde la copia que hay en `backups`, en Immich.
- Las bibliotecas externas no se incluyen.
- El Immich de Docker sigue apuntando a la carpeta anterior.

## Actualizar

Detén Immich y pulsa **Actualizar**. Primero copia la base de datos y después descarga la última versión 4.x. Immich no permite volver a una versión anterior.

## Preparar la búsqueda al arrancar

La primera búsqueda tras iniciar Immich tarda más, porque antes hay que cargar su modelo de IA. Puedes elegir al instalar, o después con **Búsqueda al arrancar**, que se cargue al iniciar Immich. A cambio, ocupa más memoria mientras está en marcha: unos 200 MB más en una prueba sin tarjeta gráfica.

Se guarda en `PRELOAD_SEARCH` y usa el modelo que tengas elegido en Immich. Si aún no está descargado, haz una búsqueda y se preparará la próxima vez. Si prefieres fijar el modelo, añade `MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL=` y su nombre en **Configuración**.

## Medir la velocidad frente a Docker

Si importaste tu Immich de Docker, **Medir velocidad** compara los dos en tu PC y genera una tabla: arranque, carga de miniaturas, búsqueda y memoria. Los abre y cierra por turnos, nunca a la vez, y tarda unos minutos.

1. Abre Docker Desktop y, si Immich está en marcha, pulsa **Detener**.
2. Cierra la aplicación de Immich en el móvil o quítale el wifi. Si sube fotos mientras está abierto el Immich de Docker, irán a la base de datos antigua.
3. Pulsa **Medir velocidad**. Se abre una ventana aparte que pide tu correo y contraseña de Immich, que no se guardan.

El resultado queda en `cache/medicion.md`. Al terminar, los dos Immich quedan cerrados. Las versiones de Immich y PostgreSQL suelen ser distintas, así que la diferencia no se debe solo a quitar Docker.

### Resultado en un PC real

Son dos mediciones del 30/12/2026 en el mismo PC. Compara cada tabla con su propio Docker, no una con otra: entre las dos también cambió el tiempo de Docker, que era el mismo.

**Sin preparar la búsqueda al arrancar**

| | Docker (Immich 4.0.0, PostgreSQL 14.19) | Sin Docker (Immich 4.0.1, PostgreSQL 19) | Sin Docker frente a Docker |
| --- | --- | --- | --- |
| Arranque hasta que responde la web | 17,1 s (16,3 s – 20,2 s) | 20,9 s (17,3 s – 22,1 s) | sin diferencia clara |
| Cargar 200 miniaturas | 1,55 s (1,50 s – 1,60 s) | 1,53 s (1,43 s – 1,65 s) | sin diferencia clara |
| Primera búsqueda tras arrancar | 1,51 s (1,45 s – 1,58 s) | 3,22 s (1,74 s – 3,47 s) | 113 % más |
| La misma búsqueda, repetida | 79 ms (78 ms – 93 ms) | 38 ms (37 ms – 49 ms) | 51 % menos |
| Memoria en reposo | 1005 MB (979 MB – 1,01 GB) | 966 MB (959 MB – 988 MB) | sin diferencia clara |
| Memoria después de usarlo | 1,45 GB (1,44 GB – 1,45 GB) | 1,10 GB (1,10 GB – 1,10 GB) | 24 % menos |

**Preparando la búsqueda al arrancar** (solo en el Immich sin Docker)

| | Docker (Immich 4.0.0, PostgreSQL 14.19) | Sin Docker (Immich 4.0.1, PostgreSQL 19) | Sin Docker frente a Docker |
| --- | --- | --- | --- |
| Arranque hasta que responde la web | 12,9 s (12,5 s – 13,6 s) | 17,9 s (14,2 s – 19,8 s) | 39 % más |
| Cargar 200 miniaturas | 1,18 s (911 ms – 1,20 s) | 1,04 s (860 ms – 1,16 s) | sin diferencia clara |
| Primera búsqueda tras arrancar | 1,25 s (950 ms – 1,28 s) | 240 ms (205 ms – 387 ms) | 81 % menos |
| La misma búsqueda, repetida | 56 ms (51 ms – 59 ms) | 23 ms (21 ms – 24 ms) | 59 % menos |
| Memoria en reposo | 1,01 GB (1,01 GB – 1,01 GB) | 1,14 GB (1,12 GB – 1,14 GB) | 12 % más |
| Memoria después de usarlo | 1,44 GB (1,44 GB – 1,45 GB) | 1,17 GB (1,17 GB – 1,18 GB) | 19 % menos |

En resumen, sin Docker las búsquedas repetidas son más rápidas. Con la búsqueda preparada al arrancar también lo es la primera, a cambio de un arranque más lento y más memoria en reposo.

Medido en Windows con un Intel Core i7-8565U, 16 GB de RAM y 6947 fotos y vídeos, con OpenVINO en los dos. Mediana de 3 rondas, alternando el orden; entre paréntesis, la más baja y la más alta. «Sin diferencia clara» significa que los resultados se solapan.

- **Las versiones de Immich y PostgreSQL son distintas**, así que las diferencias no se deben solo a quitar Docker.
- **El nuevo usó la gráfica Intel para la búsqueda; Docker, por lo que indican los archivos de su modelo, el procesador.** Eso encaja con que, sin [prepararla al arrancar](#preparar-la-búsqueda-al-arrancar), la primera búsqueda tarde más, y las siguientes menos.
- El arranque se mide con Docker Desktop y WSL ya abiertos. Abrir Docker Desktop tardó además 24 s en ese PC, y abrir [Pinokio con icono de bandeja](https://github.com/RafaelReyesCarmona/pinokio), 10 s; los dos medidos a mano una sola vez. Es una versión modificada de Pinokio que arranca antes; el original no se ha medido, así que las sumas siguientes solo valen para esta versión. Sumando el arranque de Immich de cada tabla, son unos 41 s con Docker y 31 s sin él en la primera, y unos 37 s y 28 s en la segunda.
- Las miniaturas y la búsqueda repetida se miden tras una pasada previa.
- La memoria suma los procesos de Immich, sin contar Docker Desktop ni Pinokio. Puede faltar la que reserva la gráfica, así que parte del ahorro después de usarlo podría deberse a eso.

## Tarjeta gráfica

`ML_DEVICE` decide cómo se reconocen caras y contenidos. Al importar se mantiene lo que usabas en Docker. Tras cambiarlo, pulsa **Actualizar**.

- `auto`: NVIDIA si WSL la detecta y, si no, el procesador.
- `cuda`: NVIDIA. Basta con el controlador normal de Windows.
- `openvino`: gráfica Intel. Si WSL no la ve, usa el procesador. Comprobado en un i7-8565U con la búsqueda por texto.
- `cpu` u `off`: solo procesador, o sin reconocimiento.

Los vídeos se convierten con el procesador. [Immich no admite Quick Sync en WSL2](https://docs.immich.app/features/hardware-transcoding), así que la importación desactiva Quick Sync y VAAPI si los tenías.

## Problemas frecuentes

- **«Su base de datos aún usa pgvecto.rs»**: sigue [estos pasos](#preparar-la-base-de-datos-quitar-pgvectors) y repite la importación.
- **El puerto 2283 está ocupado**: el Immich de Docker sigue abierto. Detenlo o cambia `IMMICH_PORT`.
- **Biblioteca externa no válida**: el disco de esa carpeta no está conectado. Immich no arranca hasta que lo esté, para no dar por perdidas esas fotos.
- **No existe la carpeta de fotos**: conecta el disco en el que está y vuelve a iniciar.
- **No se cierra o no arranca**: pulsa **Detener** e inicia de nuevo. Si no basta, `wsl --shutdown` reinicia WSL entero, incluidas las demás aplicaciones que lo usen.

## Estado de las pruebas

- **En un Windows real**, con Pinokio y Docker Desktop: instalación en una distribución Ubuntu 24.04 ya existente, importación desde Immich 4.0.0 con 6975 fotos y vídeos en una carpeta de Windows, y arranque de Immich 4.0.1 con la versión OpenVINO del reconocimiento.
- **En Ubuntu 24.04, simulando `wsl.exe` y `docker`**: parada, actualización, reinstalación, subida de fotos y vídeo, caras, búsqueda inteligente e importación desde Immich 2.7.5 con las fotos en un volumen.
- **En la misma simulación**: copia de las fotos, restauración en un disco vacío, cambio de carpeta y reanudación de una copia cortada.
- **Sin probar**: copia y restauración de fotos en un Windows real, creación de una distribución propia en Windows, tarjetas NVIDIA y, con la gráfica Intel, el reconocimiento de imágenes y caras (la búsqueda por texto sí la usa).

## Desarrollo

- `wsl/immichctl`: instala y ejecuta Immich dentro de Linux.
- `windows/bridge.js`: elige o crea la distribución, abre el puerto a la red, revisa Docker e importa.
- `windows/photos.js`: copia las fotos, las restaura y cambia su carpeta.
- `windows/measure.js`: compara la velocidad con el Immich de Docker.
- `versions.env`: versiones y sumas de comprobación fijadas.
- `node --test test/launcher.test.js`: pruebas rápidas del lanzador.

Proyecto no oficial, sin relación con el equipo de Immich. El icono y el nombre pertenecen a Immich, publicado con licencia AGPL-3.0.
