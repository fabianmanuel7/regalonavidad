# Amigo Secreto Familiar

Intercambio navideño con pedidos de regalo, notas de voz, fotos, un Canvas editable y una ruleta de amigo secreto.

## Ejecutar en local

Instala Node.js 24 y ejecuta:

```sh
npm ci
npm test
npm start
```

La app escucha en `http://localhost:3000`. Puedes cambiar el puerto con `PORT` y el directorio de datos con `DATA_DIR`. El servidor local guarda los pedidos y el sorteo en `data/` de forma predeterminada. La cámara y el micrófono requieren HTTPS al acceder desde otro dispositivo.

## Publicar en Vercel Hobby

1. Importa este repositorio en una cuenta personal de Vercel con plan Hobby. La configuración de despliegue está en `vercel.json`.
2. En **Storage**, crea un almacén **Vercel Blob** con acceso **Private** y conéctalo al proyecto. Vercel añade `BLOB_READ_WRITE_TOKEN`. Mantén ese token en las variables del proyecto.
3. Despliega el proyecto después de conectar el almacén. Producción y las vistas previas guardan sus datos en rutas distintas del almacén.

El sitio usa archivos estáticos y seis funciones Node.js. Vercel Blob guarda el sorteo, las sesiones y los pedidos, incluidas las capas editables, las fotos y las notas de voz. La app compacta las imágenes de pedidos grandes y limita cada pedido a 1,9 MB para que las respuestas con dos pedidos también quepan en las funciones de Vercel.

Los ocho nombres de prueba se pueden seleccionar sin contraseña. Si vas a usar datos reales con un enlace público, configura acceso por invitación antes de compartirlo.

Los avisos web se ofrecen solo en navegadores Android compatibles y solo al tocarlos desde un resultado pendiente. Vercel guarda en Blob privado las claves de Web Push y la última suscripción por participante. La demo no usa números de teléfono. El servidor local no envía notificaciones reales; las pruebas usan un proveedor simulado.
