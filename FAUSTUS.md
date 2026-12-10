# Daguerre y Faustus

photos_production_projects lista los destinos de proyecto. photos_production_send envía los originales de una revisión mediante Atlas. Con target=atlas guarda el ZIP completo en el proyecto indicado y devuelve la referencia del archivo. Pasa shot_keys para enviar solo esas tomas en el orden del tablero. photos_production_delivery recupera el estado del destino, photos_production_uses localiza los usos actuales, históricos y enviados de una foto. photos_production_resend envía la revisión completa con el destino y el proyecto de un recibo anterior. photos_production_retry reintenta con la misma petición y revisión y photos_production_deliveries lista el historial con la dirección exacta de cada toma enviada y las referencias confirmadas del destino.

album_from_stills recibe fotogramas de un montaje y crea un álbum nativo con su orden e instante. Pasa album_id a photos_production_create o photos_production_append para conservar esa procedencia en el tablero y en los envíos a Prospero y Vitruvius. Consulta family_delivery_get con request_id para recuperar la dirección y revisión confirmadas.

photos_production_list busca tableros por título y devuelve su portada y número de tomas. Los tableros de Producción se crean con photos_production_create y reciben más fotos con photos_production_append, en el orden indicado. Se abren por su dirección de familia y conservan sus originales. photos_production_reorder cambia el orden de las tomas por clave. Pasa remove_keys para retirarlas de la nueva revisión. photos_production_edit guarda una revisión al actualizar una toma y photos_production_get permite leerla después y devuelve el localizador de cada toma. photos_production_related consulta la memoria con el título y los pies de la revisión. photos_production_publish publica la revisión en la memoria central con su enlace exacto y los pies en orden. photos_production_restore_revision recupera una revisión completa como tablero actual. photos_production_restore recupera una toma guardada en el tablero actual. photos_production_compare compara dos revisiones por clave de toma y devuelve las vistas previas y enlaces de lo que ha cambiado. photos_production_revisions lista las direcciones de las revisiones guardadas. photos_production_export prepara un ZIP con los originales y el manifiesto de la revisión. photos_production_copy duplica el tablero o la revisión indicada como un tablero editable con sus originales y sin copiar las entregas. photos_production_get devuelve el orden, la vista previa, el enlace al original, el pie y la duración de cada toma, además de su instante de inicio y fin y la duración total de la revisión.

La fototeca busca y muestra fotos indexadas y organiza los resultados en álbumes. El módulo Fotos debe estar activo para trabajar con ellos.

- `visual_photo_rate` aplica una valoración a varios identificadores de foto. Usa `-1` para rechazar, `0` a `5` para puntuar y `null` para quitar la valoración. Devuelve identificadores guardados y fallidos. Admite fotos indexadas.
- Las direcciones de foto, álbum y lugar abren en la fototeca el elemento identificado.
- `visual_albums_find(q)` busca álbumes por un fragmento del nombre sin distinguir mayúsculas ni tildes. Si se omite la consulta, devuelve todos los álbumes.
- `visual_album_publish` publica el título y la dirección de un álbum en la memoria central. Informa de si se ha publicado o sigue en cola para reintento. Los archivos de imagen y sus rutas quedan en la fototeca. Las búsquedas guardadas se gestionan desde el navegador que las creó.
- `visual_album_related` busca elementos de otras aplicaciones a partir del título guardado del álbum y devuelve sus direcciones y títulos.
- `visual_album_file_reference` crea una ficha de texto en Kafka con las direcciones del álbum y de sus fotos, y devuelve la dirección del documento.
- `visual_photo_ocr` lee el texto visible de una foto o un fotograma mediante Kafka. Usa una vista previa orientada en almacenamiento compartido y devuelve el texto, el vacío o un fallo del servicio.
- `photos_search` admite `rating` para filtrar por valoración mínima, fotos sin estrellas y rechazadas.
- `visual_place_photos` recibe la clave de un lugar de la familia y devuelve sus fotos exactas. Sigue `next_offset` para recuperar las páginas restantes.
- `photos_search(root_id=...)` acota la fototeca a una carpeta indexada. Obtén su identificador con `photos_library()`.
- `photos_search(text=...)` encuentra fragmentos literales en nombres de archivo, descripciones y palabras clave. Si se omite `query`, devuelve una lista cronológica sin recurrir al modelo visual.
- `visual_photo_set_caption` guarda una descripción manual en la fototeca. Envía una cadena vacía para borrarla.
- `photos_publish(photo_id)` publica la ficha de una foto con su dirección, título, descripción y palabras clave. Devuelve si se ha publicado o sigue en cola.
- `visual_photo_related` consulta la memoria central mediante el nombre, la descripción y las palabras clave de una foto. Devuelve los resultados con sus direcciones de familia.
- `visual_document_import(uri, album_id?)` recibe una dirección PDF de Kafka y devuelve un trabajo de importación. Con un identificador de álbum, añade las páginas al final y conserva el enlace de origen. `visual_document_import_status` devuelve el álbum y el recuento al terminar. Una dirección con página selecciona solo esa página.
- `visual_photo_file_original` archiva una foto en Kafka y devuelve la dirección del documento nuevo o existente. Kafka necesita acceso al archivo original.
- `photos_album_copy(album_id, name)` devuelve un álbum independiente que conserva las referencias a fotos, el orden, la portada y los enlaces de origen.
- `photos_album_rename(album_id, name)` cambia el nombre del álbum y conserva su dirección.
- `photos_album_order` coloca primero las fotos indicadas en el orden recibido y deja las demás detrás en su orden actual.
- `visual_album_set_cover` elige una foto del álbum como portada. Envía `null` para recuperar la portada inicial.
- `visual_selection_file_pdf` archiva en Kafka un PDF de las vistas previas en el orden de la selección. Devuelve dirección, número de páginas y fotos omitidas.
- `visual_photo_add_keywords` añade palabras clave a varias fotos, conserva las existentes y devuelve las guardadas, parciales y fallidas.
