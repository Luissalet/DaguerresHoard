<img src="app-icon.png" width="96" alt="">

# Daguerre's Hoard

Biblioteca local de fotos con indexado, búsqueda ordenada por relevancia, detección de duplicados, edición no destructiva e ilustración vectorial, utilizable desde el navegador y desde un asistente por MCP.

[English](README.md) · [Inicio rápido](#cómo-se-ejecuta) · [Conectar con Faustus](#conectar-con-faustus-y-otros-asistentes) · [Referencia MCP](docs/MCP.md)

![Cuadrícula de la biblioteca de Daguerre's Hoard con datos de demostración](docs/media/library.png)

## Qué es

Daguerre's Hoard indexa carpetas locales de fotos y vídeos y permite buscar por contenido, fecha, lugar, cámara y parecido. La búsqueda por MCP devuelve resultados breves y numerados, con identificadores estables y bandas de relevancia para las coincidencias ordenadas. Un asistente con visión puede pedir una hoja de contactos numerada o imágenes individuales. La búsqueda devuelve texto por defecto.

El indexado usa embeddings de imagen CLIP con ONNX Runtime (sin PyTorch, sin llamadas a la nube), lee EXIF y GPS, geocodifica sin conexión y encuentra duplicados exactos y casi idénticos. Daguerre nunca modifica, mueve ni borra un original. El único archivo que puede escribir junto a una foto es un `.xmp` opcional con tus valoraciones y tu receta de retoque, desactivado por defecto.

La misma app aloja además un estudio visual (Fotos, Capas, Revelado y un editor de ilustración). Cada módulo se enciende al abrirlo y se puede apagar desde Proyectos.

## Qué hace

En la cuadrícula de fotos y en los resultados de búsqueda, **Valorar selección** permite puntuar, rechazar o quitar la valoración de varias fotos. Los originales se conservan y se respeta el ajuste de escritura XMP. Las búsquedas se pueden guardar con sus filtros y repetir en el mismo navegador.

**Biblioteca e indexado**
- Los escaneos incrementales en segundo plano omiten las imágenes sin cambios y avisan de las que no se pueden leer. Si una foto se mueve o renombra sin cambiar su contenido, puede conservar el identificador, el vector, la descripción y los álbumes. Admite JPEG, PNG, WebP, GIF, BMP y TIFF, además de HEIC/HEIF cuando el decodificador está disponible.
- Los vídeos (MP4, MOV, MKV, AVI, WebM y otros) usan FFmpeg para indexar fotogramas clave. Se priorizan los cambios de escena y, por defecto, se usa un fotograma de respaldo cada 30 s, con un límite de 48 por vídeo. Los fotogramas pueden aparecer en las búsquedas y abrirse en el visor de fotos. En Vídeos se puede reproducir el archivo desde un instante seleccionado. Usa `DAGUERRE_FFMPEG` y, si hace falta, `DAGUERRE_FFPROBE` para indicar ejecutables fuera de `PATH`. Consulta o cambia el límite de fotogramas, el intervalo y el indexado con `GET` o `POST /photos/api/video-settings`.
- Fecha EXIF con desfase horario cuando está disponible, cámara, objetivo, exposición, ISO, distancia focal, orientación y GPS. Si se usa la fecha del archivo, se indica.
- Cuadrícula de miniaturas con desplazamiento infinito y filtro por carpeta indexada, visor con zoom y desplazamiento sobre una vista previa grande, panel EXIF, tira de fotos similares, temas claro y oscuro, inglés y español.
- **Importar fotos**, en la Biblioteca, copia fotos y vídeos desde este dispositivo. `/photos/?video={id}` abre ese vídeo.
- Los archivos soltados en cualquier parte de Fotos entran en la biblioteca, y también en el álbum o tablero abierto. Con una foto abierta: 1–5 la valoran, `\` mantenida enseña el original, `y` pone el antes y después, Intro guarda el recorte. Escape sale de una selección y las filas al ordenar se pueden arrastrar.

**Revelado**
- Abre una foto y usa **Ajustes sugeridos**, **Luz y color** (contraste, altas luces, sombras, blancos, negros, intensidad, saturación, claridad, neblina) y los formularios de exposición y balance de blancos; la foto cambia mientras se mueve un control y cada grupo se guarda con su botón. **Revelada** / **Original** cambia la vista y **Antes y después** pone una línea que se arrastra sobre la foto.
- **Encuadre** gira, endereza, recorta arrastrando un marco sobre la foto (libre o en proporción fija) o centrado en una proporción.
- Lo revelado es lo que reciben la cuadrícula, los álbumes, los tableros, los PDF, las descargas y otras aplicaciones. El archivo original no se toca y **Volver al original** quita los ajustes. Se descarga en JPEG o PNG.
- **Copiar revelado** y **Pegar revelado** llevan la luz y el color de una foto a otras, y **Revelar selección** lo hace con varias a la vez. Cada una conserva su encuadre.
- Lo que un agente propone para una foto, un álbum o un tablero se decide en su página, cambio a cambio o todo a la vez. En una foto, **Propuesta** la enseña con el revelado propuesto junto a **Revelada** y **Original**.
- **Colores** muestra la paleta de una foto; al pulsar se copia el código.

**Búsqueda**
- **Texto exacto** encuentra fotos por nombre de archivo, descripción o palabras clave. Es compatible con filtros y búsquedas guardadas.
- El visor permite escribir, editar y borrar la descripción de una foto. La descripción se incorpora a la búsqueda.
- **Archivar PDF de la selección** crea en Kafka un PDF con las vistas previas orientadas, en el orden de selección, y abre su ficha. Los dos procesos necesitan acceder a la carpeta de intercambio.
- **Publicar en la memoria central** deja una ficha con el nombre, la descripción, las palabras clave y la dirección que abre esa foto en Daguerre.
- **Archivar original en Kafka** envía la foto original al archivo documental y permite abrir la ficha resultante desde el visor. Kafka necesita poder leer el mismo archivo.
- **Extraer texto** lee un cartel, captura o fotograma abierto mediante el servicio OCR de Kafka. Puedes copiar el texto desde el visor. Fotos y Kafka deben poder acceder a la misma carpeta temporal de la aplicación.
- Búsqueda de texto a imagen con CLIP ViT-B/32, fotos similares y filtros por fecha, año, mes, lugar, carpeta, cámara, orientación, valoración, megapíxeles, GPS e inclusión de fotogramas de vídeo. Si hay descripciones, sus coincidencias contribuyen al orden. La interfaz puede traducir consultas al inglés con Faustus. Quien llame por MCP proporciona la consulta en inglés.
- Usa filtros con la descripción vacía para obtener un listado cronológico.
- El visor recorre por páginas las fotos similares ya indexadas con sus bandas de relevancia.
- Comparar dos fotos lado a lado (A/B) y exportar una selección de hasta 20 fotos como galería HTML independiente, hoja de contactos JPEG numerada y manifiesto JSON.
- Hasta que se descargue el modelo de imagen (unos 600 MB) desde Ajustes, la interfaz indica que la búsqueda visual recurre al color. Las coincidencias en las descripciones guardadas pueden seguir contribuyendo.

**Duplicados, lugares y tiempo**
- Duplicados exactos (BLAKE2b) y casi idénticos (hash perceptual), con la copia sugerida para conservar y el espacio que ocupan las sobrantes. Puedes copiar las rutas de las sobrantes o abrir la carpeta en Windows. Los originales permanecen en su sitio.
- Geocodificación inversa sin conexión con la tabla de ciudades incluida o la descarga opcional de GeoNames `cities1000`, países y ciudades con recuento de fotos y cronología por año y mes con «un día como hoy».

**Álbumes, valoraciones y ediciones**
- **Etiquetar selección** añade palabras clave a varias fotos y conserva las anteriores. Las palabras nuevas aparecen en **Texto exacto**.
- **Elegir portada** cambia la miniatura del álbum. Puedes restaurar la primera foto como portada.
- Los fotogramas recibidos de Prospero se abren en un álbum de revisión con el orden, la dirección y el instante de origen de cada fotograma.
- **Importar PDF de Kafka** crea un álbum con las páginas del PDF o las incorpora al final de un álbum abierto. El álbum conserva un enlace a cada documento de origen. Una dirección con página importa solo esa página. Daguerre y Kafka comparten el almacenamiento de intercambio. Daguerre recoge las imágenes que Kafka genera en Taller.
- Busca en la cuadrícula por un fragmento del nombre y añade una selección de fotos a un álbum en un paso. **Ordenar fotos** guarda la secuencia de la cuadrícula y del visor del álbum. **Renombrar álbum** conserva su dirección. **Duplicar álbum** abre una copia con nombre propio, las mismas referencias, orden y portada.
- Por foto: de 0 a 5 estrellas o rechazada, etiqueta, palabras clave y receta de retoque no destructiva. En la pestaña Ficha puedes marcar la foto como rechazada y quitar el rechazo (vuelve a cero estrellas). La [sección de archivos auxiliares](#valoraciones-recetas-de-retoque-y-archivos-xmp) enumera los campos admitidos y cómo se guardan y leen.
- Genera descripciones bajo demanda para una foto o en un lote en segundo plano con el modelo global de Faustus con visión. Las descripciones guardadas se indexan para la búsqueda de texto completo.
- Iguala la exposición y el color globales a los de una foto de referencia y exporta copias PNG con un manifiesto. Desde un vídeo indexado, exporta un intervalo como MP4 independiente con un recibo JSON (requiere FFmpeg).

**Estudio visual**
- En **Preparar para producción**, pulsa **Sugerir tomas** para comparar hasta 250 fotos consecutivas de una selección o un álbum. La sugerencia conserva una toma de cada grupo parecido, salvo si todas están rechazadas. Las estrellas tienen prioridad. En caso de empate, compara el detalle visible y la proporción de tonos extremos en las miniaturas. Son indicios de nitidez y exposición. Comprueba los grupos antes de crear o ampliar un tablero. Puedes marcar varias fotos, recuperar una rechazada, sustituir la elegida o volver a todas. No cambia las valoraciones ni los originales.
- En cada toma del tablero, abre **Comparar encuadres**. Marca el motivo arrastrando o introduce sus límites en porcentaje. Compara los recortes centrados y ajustados en 16:9, 1:1, 4:5 y 9:16. Guarda el encuadre en una revisión y descarga el PNG por separado o en el ZIP junto con el original. Los envíos siguen usando el original.
- **Preparar para producción** guarda una selección ordenada con los pies, las duraciones y los originales de cada toma. Puedes añadir fotos desde la biblioteca o un álbum a un tablero existente. **Traer tomas de otro tablero** incorpora las tomas marcadas de su versión actual o de una revisión guardada y permite editarlas por separado. La lista muestra la portada, el número de tomas y la duración total de cada tablero. Permite buscar por título y conserva el filtro al volver desde una ficha. La ficha de Producción permite reordenar, duplicar, quitar, editar o sustituir tomas y conserva sus revisiones. En **Ordenar tomas**, marca varias para moverlas juntas al principio o al final. Abre una revisión guardada para comparar sus tomas con el tablero actual y restaurar una toma con su original, pie y duración. También puedes recuperar una revisión completa como tablero actual. Publica la revisión abierta para recuperar su título, sus pies y los enlaces exactos de sus entregas confirmadas desde la memoria central. **Relacionado** abre las entregas confirmadas de esa revisión y usa el título y los pies para encontrar elementos de otras aplicaciones. Duplica el tablero o la revisión abierta para trabajar sobre una copia. **Crear tablero con tomas elegidas** conserva solo las tomas marcadas, en su orden original. **Previsualizar montaje** reproduce las tomas con sus pies y duraciones. Desde la previsualización, salta a la toma visible para editarla o consultarla. La ficha muestra la duración total y el tramo de cada toma. **Editar pies de tomas** guarda los pies modificados en una sola revisión. **Ajustar duración de tomas** permite prever el nuevo total y guardar una duración común para las tomas marcadas en una sola revisión. Busca en el selector por pie o nombre de archivo y salta a la posición original de la toma. La dirección del tablero conserva la toma elegida al recargar la página. Descarga el original retenido de cada toma o la revisión abierta en un ZIP con un manifiesto ordenado. Enviar la revisión a Atlas guarda el ZIP en el proyecto elegido y enlaza el archivo en el recibo. **Enviar a la familia** comparte un tablero completo o las tomas elegidas por Atlas y enlaza las entregas confirmadas de Prospero, Vitruvius o Seurat. En el envío a Prospero puedes elegir una toma como referencia de estilo y abrirla en su revisión exacta desde el recibo. Puedes abrir y compartir una revisión guardada o una toma exacta desde el historial. El historial muestra la duración total de cada revisión, permite abrir su última entrega confirmada por destino y filtrar las revisiones que tienen una. Los álbumes de fotogramas enlazan con el montaje y el proyecto de origen. Cuando el tablero procede de un único proyecto recibido, el formulario lo propone y las tomas conservan los instantes de origen. La ficha de foto enlaza sus usos en tableros vigentes y en revisiones anteriores, junto con las entregas confirmadas. **Entregas de esta toma** abre sus destinos exactos desde el tablero y señala las entregas que usaron la foto anterior. El historial muestra todas las tomas enviadas, incluidas las retiradas o sustituidas, y permite abrir el plano, la lámina o la pose que identifique el recibo. Actualiza los recibos pendientes y permite reintentar con la revisión y los datos originales. Desde un recibo anterior puedes enviar la revisión actual completa al mismo destino.
- El estudio en `/` enlaza con Fotos, que incluye Capas y Revelado, en `/photos/` y con el editor vectorial en `/vector/`. Puedes transferir una foto a un documento vectorial editable, conservar sus revisiones y exportar un PNG de vuelta a la biblioteca. Los proyectos conservan figuras de diagrama completas (`.vfigure`) para consultarlas y descargarlas, y pueden crear copias ráster en Vector o Capas. Se admite importar un subconjunto ráster de un paquete de Compositor como documento por capas editable.
- Fotos e Ilustración se encienden al abrirlos. En Proyectos puedes apagarlos, y así se quedan hasta que los enciendas. Los catálogos y el historial de proyectos se pueden consultar con ambos apagados. Véanse el [manual del estudio](docs/STUDIO930.md), los [motores de imagen por capas](docs/CRAFT-ENGINES.es.md) y las [conexiones nativas](docs/NATIVE-CONNECTIONS.md).

**Actividad del asistente**
- Las llamadas del asistente sobre fotos y vídeos que llegan a la biblioteca aparecen en «Actividad del asistente», con la herramienta, un resumen de los argumentos, la duración y si hubo éxito o error. Las acciones de la interfaz usan rutas propias.

## Cómo se ejecuta

Requiere Python 3.11 o posterior. Para compilar la interfaz, usa Node.js con npm. El lanzador de Windows recomienda Node.js 22. Compilar Capas, Revelado o el motor vectorial desde el código requiere también las [herramientas de compilación nativa](docs/STUDIO930.md#build-and-launch-from-source). Descarga el modelo de imagen en **Ajustes → Modelo de imagen** cuando lo necesites.

Windows (PowerShell):

```powershell
git clone https://github.com/Luissalet/DaguerresHoard.git
cd DaguerresHoard
.\scripts\start.ps1 -Demo      # primera vez: crea .venv, instala el lock, compila la interfaz y abre el navegador
```

O haz doble clic en **`Iniciar Daguerre.cmd`** para arrancar y **`Detener Daguerre.cmd`** para parar. Usa `.\scripts\start.ps1` para el perfil habitual, añade `-Port 8820 -NoBrowser` para usar otro puerto sin abrir el navegador y ejecuta `.\scripts\stop.ps1 -Port 8820` para parar esa instancia. El lanzador guarda los registros de salida y errores en `data/logs/` o en `data-demo/logs/` con `-Demo`.

Linux / macOS:

```bash
git clone https://github.com/Luissalet/DaguerresHoard.git
cd DaguerresHoard
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-lock.txt
.venv/bin/python -m pip install -e . --no-deps
.venv/bin/python scripts/build_studio_assets.py
.venv/bin/python -m daguerre_hoard --demo --no-browser
```

Abre <http://127.0.0.1:8814>. Capas, Revelado y el motor vectorial necesitan dos órdenes más, con las [herramientas de compilación nativa](docs/STUDIO930.md#build-and-launch-from-source) instaladas. Lo demás funciona sin ellas:

```bash
.venv/bin/python scripts/build_engines.py
.venv/bin/python daguerre_hoard/studio_native/durer/scripts/build_engine.py
```

Para la demostración, elige **Preparar la demo** en el menú de Proyectos. Añade tus carpetas y, si quieres, patrones de exclusión desde Fotos → Ajustes en el perfil habitual.

La aplicación admite `--port`, `--data-dir`, `--demo` y `--no-browser`. El perfil contiene la base de datos, miniaturas, vectores, caché del modelo y registros de la aplicación. La ubicación se elige por este orden: `--data-dir`, `DAGUERRE_DATA_DIR` y, si ejecutas desde el código, `data/` o `data-demo/`. El [paquete de Windows](docs/STUDIO930.md#installed-windows-package) usa un perfil separado por defecto.

## Conectar con Faustus y otros asistentes

Daguerre declara su conexión con Faustus en `faustus-plugin.json`. Para descubrirlo, arranca la aplicación y añádela desde las apps cercanas de Faustus. Su dirección por defecto es `127.0.0.1:8814` y `GET /api/health` identifica el servicio. Tú decides qué módulos activar al conectarte o consultar las herramientas.

**Abrir por dirección.** La memoria de la familia guarda fotos, álbumes y lugares como `hoard://daguerre/photo/<id>`, `hoard://daguerre/album/<id>` y `hoard://daguerre/place/<clave>`. El bloque `x-family.open` del manifiesto las traduce a `/photos/?photo=<id>` (el visor en esa foto), `/photos/?album=<id>` (el álbum) y `/photos/?place=<clave>` (las fotos del lugar exacto en la página Lugares), de modo que el Hub y las demás apps abren el elemento concreto. `GET /photos/api/places/by-key/<clave>` devuelve los datos del lugar y su grupo de ciudad. El sufijo `/photos` lista las fotos del lugar por páginas. Fotos se enciende al abrirlas. Desde el detalle del álbum o al guardar una selección puedes copiar su dirección o publicar el título y la dirección en la memoria central. **Crear ficha en Kafka** archiva ese título y las direcciones del álbum y de sus fotos como documento de texto, con acceso directo a la ficha. Los detalles de álbum y fotografía muestran «Relacionado en la familia» y abren los resultados en su aplicación. El visor permite copiar la dirección de la foto.

Para un cliente MCP por stdio, sustituye `<repositorio>` por la ruta completa al repositorio.

```json
{
  "mcpServers": {
    "daguerre": {
      "command": "<repositorio>/.venv/Scripts/python.exe",
      "args": ["-I", "-m", "daguerre_hoard.mcp_server"],
      "env": { "DAGUERRE_URL": "http://127.0.0.1:8814" }
    }
  }
}
```

El lanzador instala el paquete en modo editable (`python -m pip install -e . --no-deps`). En Linux o macOS, usa `.venv/bin/python` en la configuración del cliente e instala el paquete en ese mismo entorno. `DAGUERRE_URL` vale `http://127.0.0.1:8814` por defecto y admite direcciones HTTP de bucle local. Para una demo u otro perfil, pasa al adaptador el `DAGUERRE_DATA_DIR` de la aplicación o indica el archivo del token de ese perfil con `DAGUERRE_TOKEN_FILE`. `DAGUERRE_TOKEN` pasa el token directamente y tiene prioridad.

`GET /api/agent/tools` lista el catálogo de la aplicación. Llama a las herramientas por MCP o con `POST /api/agent/call` y el token de la aplicación. Consulta los argumentos, resultados y límites en la [referencia MCP](docs/MCP.md).

| Área | Herramientas |
| --- | --- |
| Búsqueda y visualización | `photos_search`, `photos_similar`, `photos_show` (hasta 4 imágenes, 200 KB cada una), `photos_describe`, `photos_timeline`, `photos_library` |
| Duplicados | `photos_duplicates` |
| Vídeos | `videos_list`, `videos_describe`, `videos_export_clip` |
| Biblioteca y álbumes | `photos_add_folder` (solo añade), `photos_album` (solo añade), `photos_export` |
| Revelado, ediciones y archivos auxiliares | `photo_develop` (enseña la foto con unos ajustes, sin guardarlos), `photos_develop_batch`, `photos_edits`, `photos_set_edits`, `photos_sidecar`, `photos_match_reference` |
| Capas y Revelado | `image_engines`, `image_tools`, `image_call`, `image_develop_photo`, `image_create_layered_document`, `image_create_layered_photo`, `image_import_compositor`, `image_open_editor`. Se conservan los nombres `craft_*` equivalentes que recoge la referencia |
| Estudio y Vector | `visual_modules`, `visual_module_set`, `visual_projects`, `visual_project_create`, `visual_project_photo`, `visual_project_export`, `visual_project_figure`, `visual_demo_prepare` y las [herramientas vectoriales](daguerre_hoard/studio_native/durer/mcp-catalog.json) |

Los agentes pueden añadir carpetas y álbumes a la biblioteca. Desde la interfaz de Fotos puedes quitarlos y activar la escritura de archivos auxiliares. Consulta [`skills/find-photos/SKILL.md`](skills/find-photos/SKILL.md) para el flujo de trabajo con fotos.

**Skills y compatibilidad.** `faustus-plugin.json` solicita `photo-library-curation`, `image-composition` y `revision-aware-media`. Cuando la biblioteca compartida de skills está disponible, el agente puede consultarlas con `skills_list` y `skill_read`, y explorar y gestionar la selección con `skills_library` y `skills_assign`. La identidad vectorial anterior (`durer`) se conecta con `daguerre_hoard.compat_mcp --module vector`, con su [propio manifiesto](compatibility/durer/faustus-plugin.json) y sus skills.

**Modelos compartidos.** Las descripciones bajo demanda y la traducción automática de consultas usan el modelo global seleccionado en Faustus a través de Hoard Link. Las descripciones requieren que el modelo declare capacidad de visión. Si falla la traducción, la búsqueda usa la consulta original e informa del error. La búsqueda con CLIP se ejecuta en local. Usa `HOARD_FAUSTUS_URL` para indicar expresamente la dirección de Faustus y `HOARD_FAUSTUS_TOKEN` si requiere un token.

**Asistente flotante.** El lanzador compartido de Hoard Link abre el panel de Faustus. En Fotos, el panel puede recibir contexto de la foto, el álbum, el vídeo o el formulario compatible que tengas abierto, incluidos los cambios sin guardar. Las vistas compatibles se actualizan en el sitio tras cada turno y conservan los campos que hayas editado.

## Comprobar exposición

Abre una foto JPEG, PNG o WebP de la biblioteca y pulsa **Comprobar exposición**.
Mueve el control entre −2 y +2 EV y pulsa **Comparar**. Los dos histogramas RGB
comparten escala logarítmica. **Ver recortes** marca en cian las zonas con
canales a 0, en rojo las que llegan a 255 y en magenta las que presentan ambos
extremos. Las tablas cuentan los píxeles visibles a resolución completa.
**Descargar PNG** comprueba la huella del archivo de partida y vuelve a abrir
la copia para verificar los píxeles, la transparencia y el histograma. El
original y la receta de retoque se conservan intactos.

La prueba parte de una foto ya revelada, orientada en sRGB de 8 bits, y ajusta
la exposición en luz lineal. No recupera datos del sensor ni aplica otros
ajustes de la receta. Admite imágenes fijas de hasta 32 MP y 96 MiB. El PNG
se entrega sin los metadatos de origen.

## Valoraciones, recetas de retoque y archivos .xmp

Daguerre guarda las ediciones en su base de datos y conserva intacto el archivo de la foto. Usa el visor (**Revelado** y **Ficha**), `PUT /photos/api/photos/{photo_id}/edits` o `photos_set_edits`.

| Campo de la receta | Rango | Propiedad XMP |
| --- | --- | --- |
| `exposure` | -5 a +5 EV | `crs:Exposure2012` |
| `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `clarity` | -100 a 100 | `crs:*2012` |
| `vibrance`, `saturation`, `dehaze` | -100 a 100 | `crs:Vibrance`, `Saturation`, `Dehaze` |
| `temperature` (K), `tint` | 2000-50000, -150 a 150 | `crs:Temperature`, `crs:Tint` |
| `crop` `{left, top, right, bottom, angle}` | bordes 0-1, ángulo -45 a 45 | `crs:Crop*`, `HasCrop` |
| `orientation` | EXIF 1-8 | `tiff:Orientation` |
| valoración, etiqueta, palabras clave | -1/0-5, texto, lista | `xmp:Rating`, `xmp:Label`, `dc:subject` |
| receta completa | | `daguerre:Recipe` (JSON), para no perder nada en un viaje de ida y vuelta |

- **La escritura es opcional** (Ajustes → *Escribir archivos .xmp junto a las fotos editadas*). Si la activas, las ediciones compatibles pueden guardarse también en `IMG_0001.xmp` junto a `IMG_0001.jpg`. Si otro archivo comparte el nombre, Daguerre usa `IMG_0001.jpg.xmp`.
- Daguerre fusiona sus campos con los del archivo existente si es válido y escribe el resultado de forma atómica. Guarda una copia de los archivos auxiliares que haya creado o cambiado otro programa en `xmp-backups/` dentro del perfil. El XMP no válido queda intacto.
- **La lectura siempre está activa.** Los escaneos leen archivos auxiliares nuevos o modificados, y comprueban el XMP incrustado de las fotos nuevas o modificadas que carecen de archivo auxiliar. Los ajustes importados que quedan sin aplicar, como las curvas de tono, HSL y máscaras, se enumeran y se conservan en el origen.
- El XML de los archivos no es de fiar: se rechazan DOCTYPE y declaraciones de entidades y se limitan tamaño, profundidad y número de nodos.
- Daguerre revela la receta completa y la conserva además como metadatos para otros reveladores. Sus cálculos son propios: otro programa puede dar un resultado parecido, no idéntico. La biblioteca indexa los formatos de foto y vídeo indicados arriba.

## Arquitectura

Un estudio ASGI aloja la biblioteca de fotos en FastAPI y el editor vectorial. La biblioteca usa un motor en Python puro, SQLite (WAL) y una interfaz React 19 + Vite. El adaptador MCP se comunica con el estudio por HTTP. Véase [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```mermaid
flowchart LR
    UI["Estudio e interfaz de Fotos en React"] -->|"HTTP (rutas de la interfaz)"| API["Estudio ASGI<br/>127.0.0.1:8814"]
    AI["Asistente de IA<br/>(Faustus o cualquier cliente MCP)"] -->|"MCP stdio"| MCP["mcp_server.py"]
    MCP -->|"HTTP /api/agent/*"| API
    API --> ENG["Módulo Fotos (FastAPI)"]
    ENG --> DB[("SQLite (WAL)<br/>índice, álbumes, auditoría")]
    ENG --> CLIP["CLIP ViT-B/32<br/>ONNX Runtime"]
    ENG -->|"lectura de originales y XMP opcional"| PICS[/"Tus carpetas de fotos"/]
    ENG --> HL["HoardLink"] --> LLM["Modelo global de Faustus"]
```

| Ruta | Contenido |
| --- | --- |
| `daguerre_hoard/` | Paquete Python: API, motor de la biblioteca, escaneo, embeddings, duplicados, geocodificación, XMP, adaptador MCP, estudio |
| `frontend/` | Interfaz React 19 + Vite |
| `native/`, `daguerre_hoard/studio_native/` | Motores de imagen por capas, revelado y vectorial y editores de escritorio |
| `docs/` | Arquitectura, referencia MCP, casos de uso, manuales del estudio y de los motores |
| `skills/` | Skills para los agentes que se conectan |
| `scripts/` | Lanzadores, compiladores, demo y capturas |
| `tests/` | Suite de pytest |

## Desarrollo

```bash
.venv/bin/python -m pytest -q            # pruebas locales, sin descargas de modelos ni GPU
.venv/bin/python -m pytest -q -m model   # prueba opcional con el CLIP real
cd frontend && npm test                  # pruebas de comportamiento de la interfaz
```

En Windows usa `.venv/Scripts/python.exe` para las órdenes de Python.

## Privacidad y seguridad

- Escucha en `127.0.0.1`. La guardia común comprueba `Host`, el origen y los metadatos de petición del navegador. `DAGUERRE_ALLOWED_HOSTS` añade nombres permitidos a esa comprobación y el servidor sigue escuchando en el bucle local. Las llamadas a herramientas de agente usan el `mcp-token` del perfil.
- Desde Ajustes puedes descargar expresamente el modelo CLIP de Hugging Face y el conjunto de datos de GeoNames. Las descripciones y la traducción automática de consultas se conectan al servicio Faustus configurado.
- Los originales solo se leen. Quitar una carpeta en Ajustes borra los datos propios de Daguerre sobre ella, nunca los archivos.
- Los nombres de lugares proceden de [GeoNames](https://www.geonames.org/) (CC BY 4.0) cuando se descarga el conjunto completo.

## Límites conocidos

- Los escaneos se ejecutan bajo demanda. Inicia un escaneo desde Ajustes o añade una carpeta para poner en cola el primer escaneo.
- La búsqueda vectorial calcula la similitud de coseno por fuerza bruta sobre los vectores indexados.
- Un grupo de casi duplicados puede encadenar fotos parecidas, por eso su espacio se muestra como «hasta».
- Usa las bandas de relevancia de la búsqueda para orientar la revisión de los resultados ordenados.
- Algunos motivos y los nombres de las ciudades aún aparecen en inglés en la interfaz en español.

<details>
<summary>Pantallas</summary>

![Búsqueda de «puesta de sol sobre el mar»](docs/media/search.png)
![Una foto con sus ajustes de revelado](docs/media/lightbox.png)
![Tablero de tomas](docs/media/board.png)
![Línea temporal por año y mes](docs/media/timeline.png)
![Lugares agrupados por país y ciudad](docs/media/places.png)
![Ajustes](docs/media/settings.png)

Todas capturadas de la biblioteca de demostración de imágenes generadas.
</details>

## Licencia

[MIT](LICENSE).
