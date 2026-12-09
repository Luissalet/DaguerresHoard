# Daguerre y Faustus

La fototeca busca y muestra fotos indexadas y organiza los resultados en álbumes. El módulo Fotos debe estar activo para trabajar con ellos.

- `visual_photo_rate` aplica una valoración a varios identificadores de foto. Usa `-1` para rechazar, `0` a `5` para puntuar y `null` para quitar la valoración. Devuelve identificadores guardados y fallidos. Admite fotos indexadas.
- Las direcciones de foto, álbum y lugar abren en la fototeca el elemento identificado.
