# Immich en WSL2 con Pinokio, sin Docker

Lanzador de [Pinokio](https://pinokio.co) que instala y ejecuta [Immich](https://github.com/immich-app/immich) en Windows usando WSL2. No necesita Docker Desktop ni el motor de Docker.

## Cómo funciona

- Crea una distribución WSL propia, `immich-pinokio`, con Ubuntu 24.04. No toca las que ya tengas.
- Descarga los binarios oficiales que publica Immich (servidor, reconocimiento y PostgreSQL 19 con VectorChord) y los ejecuta directamente como procesos de Linux, aislados con `bubblewrap`. Immich solo los publica como imágenes de contenedor, así que se descargan de ahí y se extraen, sin compilar nada.
- La cola de trabajos usa el Redis de Ubuntu.
- Pinokio instala, inicia, detiene, actualiza y migra.

## Instalar

Necesitas Windows 10 u 11 de 64 bits, 6 GB de RAM o más, y unos 10 GB libres además de tus fotos.

1. En Pinokio, abre **Discover → Download from URL** y pega la dirección de este repositorio.
2. Pulsa **Instalar**. Si falta WSL2, Windows pedirá permiso para instalarlo; después reinicia y vuelve a pulsar **Instalar**.
3. Si ya usabas Immich con Docker, **no lo inicies todavía**: migra primero.
4. Pulsa **Iniciar** y luego **Abrir Immich**.

La primera vez que uses la búsqueda o las caras se descargan los modelos de IA (unos 2,5 GB). Si esa descarga se corta, detén e inicia Immich.

## Migrar desde Docker

Conserva usuarios, contraseñas, álbumes, caras, fotos y vídeos, aunque estén en volúmenes gestionados por Docker.

1. Comprueba en tu Immich de Docker que la versión es la 1.133 o posterior.
2. Deja Docker Desktop abierto, con Immich y su base de datos creados.
3. En Pinokio pulsa **Migrar desde Docker** y espera a `MIGRACIÓN TERMINADA`.
4. Pulsa **Iniciar** y revisa tus fotos.

Qué hace: comprueba versiones y espacio, para el servidor de Immich en Docker, copia la base de datos y todos los archivos, cuenta que no falte ninguno y restaura en el Immich nuevo. Los volúmenes de Docker se leen en modo de solo lectura y **no se borran**. Durante la migración necesitas espacio para una segunda copia de las fotos.

- Si algo falla, tu Immich de Docker sigue igual: vuelve a arrancarlo con `docker start immich_server`.
- Solo migra si el Immich nuevo no tiene usuarios. Nunca reemplaza datos.
- Las bibliotecas externas que sean carpetas de Windows se siguen leyendo de su sitio. Las que estén en volúmenes se copian.
- Si tienes varios contenedores de Immich, indica cuáles en las variables `IMMICH_DOCKER_SERVER` y `IMMICH_DOCKER_DATABASE`.

Docker puede volver a arrancar su Immich al reiniciar el PC y ocupar el puerto 2283. Cuando todo esté comprobado, ejecuta `docker compose down` en la carpeta de tu instalación antigua. **No añadas `-v`**, que borra los volúmenes, hasta tener una copia de seguridad.

## Usarlo desde el móvil

Al iniciar, el terminal muestra la dirección para la aplicación móvil, por ejemplo `http://192.168.1.20:2283`. La primera vez, Windows preguntará si permites el acceso a la red: acepta para redes privadas. Si no quieres abrirlo a tu red, pon `LAN_ACCESS=no`.

## Dónde están los datos

| Qué | Dónde |
| --- | --- |
| Fotos y vídeos | `\\wsl.localhost\immich-pinokio\var\lib\immich\library` |
| Base de datos | `\\wsl.localhost\immich-pinokio\var\lib\immich\postgres` |
| Copias de la base de datos | `\\wsl.localhost\immich-pinokio\var\lib\immich\backups` y `library\backups` |
| Registros | `\\wsl.localhost\immich-pinokio\var\lib\immich\logs` |

Mira estas carpetas, pero no cambies nada en ellas a mano. Para guardar las fotos en otro disco, usa `UPLOAD_LOCATION` en **Configuración**.

Borrar la aplicación en Pinokio no borra las fotos. Solo se eliminan con `wsl --unregister immich-pinokio`, que lo **borra todo sin vuelta atrás**.

Haz copias de seguridad de la carpeta de fotos además de la base de datos: una sin la otra no basta.

## Actualizar

Detén Immich y pulsa **Actualizar**. Primero copia la base de datos y después descarga la última versión 4.x. Immich no permite volver a una versión anterior.

## Tarjeta gráfica

Con `ML_DEVICE=auto` se usa la versión CUDA si WSL detecta una tarjeta NVIDIA (descarga de unos 2,8 GB). Basta con el controlador normal de Windows. Pon `cpu` para no usarla y pulsa **Actualizar**.

## Problemas frecuentes

- **El puerto 2283 está ocupado**: el Immich de Docker sigue abierto. Detenlo o cambia `IMMICH_PORT`.
- **Biblioteca externa no válida**: el disco de esa carpeta no está conectado. Immich no arranca hasta que lo esté, para no dar por perdidas esas fotos.
- **No se cierra o no arranca**: ejecuta `wsl --terminate immich-pinokio` e inicia de nuevo.

## Estado de las pruebas

Probado en Ubuntu 24.04 con Immich 4.0.1: instalación, arranque, parada, actualización, fotos, vídeo, caras, búsqueda inteligente y migración desde un Immich 2.7.5 con PostgreSQL 14. Las órdenes `wsl.exe` y `docker` se simularon en esas pruebas. **Falta probarlo en un Windows real** con Pinokio, Docker Desktop y tarjeta NVIDIA.

## Desarrollo

- `wsl/immichctl`: instala y ejecuta Immich dentro de Linux.
- `windows/bridge.js`: crea la distribución, abre el puerto a la red y migra.
- `versions.env`: versiones y sumas de comprobación fijadas.
- `node --test test/launcher.test.js`: pruebas rápidas del lanzador.

Proyecto no oficial, sin relación con el equipo de Immich. El icono y el nombre pertenecen a Immich, publicado con licencia AGPL-3.0.
