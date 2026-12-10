# Amigo Secreto Familiar

Intercambio navideño con pedidos de regalo, notas de voz, fotos, un Canvas editable y una ruleta de amigo secreto.

## Ejecutar

Requiere Node.js 20 o posterior. Desde la raíz del proyecto:

```sh
node server.mjs
```

Abre `http://localhost:3000`. La cámara y el micrófono requieren HTTPS al acceder desde otro dispositivo. El servidor acepta las variables `PORT` y `DATA_DIR`. Guarda los pedidos y el sorteo en `data/` de forma predeterminada. Los seis nombres y la selección de perfil por nombre están pensados para pruebas.

## Publicación

El proyecto necesita un servidor Node.js accesible por HTTPS con almacenamiento persistente para compartir los pedidos y mantener un sorteo único. GitHub Pages puede servir archivos estáticos. Para usarlo como frontend, hay que desplegar la API por separado y conectar ambos orígenes.
