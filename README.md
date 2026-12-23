# Lumen — Editor de imágenes 100 % en el navegador

Editor local de imágenes con recorte por proporciones, rotación, volteo,
redimensionado, ajustes de color por capas reversibles e historial no
destructivo. No hay servidor de imágenes, cuentas ni subidas: todo el
procesamiento ocurre en tu dispositivo.

## Cómo abrirlo

No tiene dependencias ni paso de compilación.

- **Doble clic en `index.html`**: funciona directamente con `file://`. El
  worker se carga desde una copia incrustada en el HTML porque los navegadores
  bloquean los workers externos en ese protocolo.
- **Servidor local (recomendado)**: sirve la carpeta con cualquier servidor
  estático, por ejemplo:

  ```bash
  python3 -m http.server 8080
  ```

  y abre `http://localhost:8080/`.

## Funciones

- **Recorte**: proporciones libres, original, 1:1, 4:3, 3:2, 16:9, 9:16, 3:4,
  2:3, 4:5 y 5:4. Puedes mover el marco, arrastrar esquinas/bordes o dibujar
  un recorte nuevo. Rotar dentro del modo recorte intercambia la proporción
  (por ejemplo 16:9 → 9:16).
- **Orientación**: rotación de 90° en ambos sentidos y volteo horizontal y
  vertical. Se puede rotar/voltear también mientras se recorta.
- **Redimensionado**: ancho y alto en píxeles, proporciones bloqueadas o
  libres, presets de 25 % a 150 %, tamaño natural y validación de límites.
- **Ajustes por capas**: brillo, contraste, saturación y temperatura. Cada
  ajuste es una capa independiente que se puede desactivar, activar,
  reordenar, restablecer o eliminar. La imagen original nunca se modifica.
- **Historial no destructivo**: cada acción crea un paso al que puedes volver
  con un clic, con Deshacer/Rehacer. Se conservan hasta 120 pasos.
- **Exportación**: PNG (sin pérdida y con transparencia), JPEG y WebP, con
  control de calidad del 10 % al 100 %. Antes de exportar se calcula el peso
  real del archivo y se muestra también el resultado de la descarga.
- **Imágenes grandes**: todo el trabajo pesado (decodificación, render y
  codificación) vive en un Web Worker. Las imágenes de más de 20 MP muestran
  la insignia «Worker» y la interfaz sigue respondiendo.
- **Otros**: arrastrar y soltar, pegar desde el portapapeles, zoom con rueda,
  gestos o botones, paneo, ajuste a la ventana, diseño responsive con cajones
  laterales en móvil y tabla de comprobación de formato del navegador.

## Atajos

| Acción | Atajo |
| --- | --- |
| Abrir imagen | `Ctrl/Cmd + O` |
| Deshacer | `Ctrl/Cmd + Z` |
| Rehacer | `Ctrl/Cmd + Shift + Z` o `Ctrl + Y` |
| Aplicar recorte | `Intro` |
| Cancelar recorte | `Esc` |
| Alejar / acercar | `-` / `+` (o rueda del ratón) |
| Ajustar a la ventana | `0` |
| Alternar ajuste / 100 % | doble clic en el lienzo |

`Ctrl/Cmd + Z` funciona aunque el foco esté en un deslizador de ajuste; en
campos de texto se conserva el deshacer nativo del navegador.

## Arquitectura

```
index.html              Interfaz, estilos e inclusión del worker para file://
styles.css              Tema oscuro, componentes y reglas responsive
js/app.js               Estado, historial, recorte, vista previa, UI y puente al worker
js/worker.js            Decodificación, render, capas y codificación
tools/embed-worker.mjs  Sincroniza la copia incrustada del worker en index.html
```

### Motor de render

El worker elige el mejor motor disponible y degrada con elegancia:

1. **WebGL 2** (shader en worker; recorte, orientación, tamaño y todas las
   capas se resuelven en una sola pasada).
2. **WebGL 1** si WebGL 2 no está disponible.
3. **Canvas 2D con `ctx.filter`** (brillo, contraste y saturación) y paso por
   píxel para temperatura.
4. **Canvas 2D por píxel** si el navegador no implementa `ctx.filter`.

La interfaz indica el motor activo en la barra superior. Si WebGL falla o se
pierde el contexto, se continúa con Canvas 2D sin perder la edición.

La vista previa trabaja con un máximo de 2048 px en el lado mayor para
mantener la fluidez; la exportación siempre se renderiza a la resolución de
salida completa. Las peticiones del worker se procesan en cola para que una
estimación de peso, una vista previa o una carga nueva nunca pisen un render
en curso.

### Fórmulas de ajuste

- Brillo: `rgb * (1 + v/100)`.
- Contraste: `(rgb - 0.5) * (1 + v/100) + 0.5`.
- Saturación: mezcla con la luminancia `0.2126 R + 0.7152 G + 0.0722 B`
  usando `1 + v/100`.
- Temperatura: `R * (1 + 0.24k)`, `G * (1 + 0.03k)`, `B * (1 - 0.24k)` con
  `k = v/100`.

Cada capa se aplica en orden y se recorta a `[0, 1]`, igual en WebGL y en los
dos caminos de Canvas 2D.

## Límites

- Hasta **16 capas** de ajuste.
- Salida de hasta **12 000 px** por lado y **80 MP** (se valida en la interfaz
  y de nuevo en el worker).
- Archivos de entrada de hasta **300 MB**; si la salida natural supera los
  límites se ajusta y se avisa.
- JPEG no admite transparencia: se aplana sobre blanco. PNG y WebP la
  conservan.
- La orientación EXIF se respeta cuando el navegador la admite en
  `createImageBitmap`.

## Compatibilidad

Pensado para navegadores actuales de escritorio y móvil con Web Workers,
`OffscreenCanvas`, `createImageBitmap` y `File.arrayBuffer`. El formato WebP o
cualquier otro que el navegador no sepa codificar se deshabilita
automáticamente en el panel de exportación.

## Desarrollo

No hay `npm install` ni bundler. Si editas `js/worker.js`, sincroniza la copia
que usa el modo `file://`:

```bash
node tools/embed-worker.mjs
```

La copia incrustada no se usa cuando la página se sirve por HTTP: en ese caso
el worker carga directamente `js/worker.js`.
