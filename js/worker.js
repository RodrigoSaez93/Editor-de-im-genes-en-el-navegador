/* ══════════════════════════════════════════════════════════════════════════
   Lumen · Worker de imagen
   Decodifica, renderiza (WebGL 2 → WebGL → filtros de Canvas 2D) y codifica
   sin tocar el hilo principal. Así las imágenes grandes (> 20 MP) no bloquean
   la interfaz.
   ══════════════════════════════════════════════════════════════════════════ */

const MAX_LAYERS = 16;
const MAX_OUTPUT_SIDE = 12000;
const MAX_OUTPUT_PIXELS = 80_000_000;
const PREVIEW_MAX = 2048;

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const TYPE_INDEX = { brightness: 0, contrast: 1, saturation: 2, temperature: 3 };
const IDENTITY = [1, 0, 0, 0, 1, 0]; // [m00, m01, m02, m10, m11, m12] (fila Mayor)

let caps = null;
let capsPromise = null;
let source = null;
let glState = null;
let glFailed = false;
let exportCache = null;

/* ───────────────────────────── Utilidades ──────────────────────────────── */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clampByte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

function invertAffine(m) {
  const a = m[0], b = m[1], tx = m[2], c = m[3], d = m[4], ty = m[5];
  const det = a * d - b * c || 1;
  return [
    d / det, -b / det, (b * ty - d * tx) / det,
    -c / det, a / det, (c * tx - a * ty) / det,
  ];
}

function orientedDims(m, w0, h0) {
  const swapped = Math.abs(m[0]) < 0.5;
  return swapped ? [h0, w0] : [w0, h0];
}

function normalizeState(raw) {
  const s = raw || {};
  const orientation = Array.isArray(s.orientation) && s.orientation.length === 6
    ? s.orientation.map(Number)
    : IDENTITY.slice();
  const c = s.crop || { x: 0, y: 0, w: 1, h: 1 };
  const crop = {
    x: clamp(Number.isFinite(+c.x) ? +c.x : 0, 0, 1),
    y: clamp(Number.isFinite(+c.y) ? +c.y : 0, 0, 1),
    w: clamp(Number.isFinite(+c.w) ? +c.w : 1, 0.0001, 1),
    h: clamp(Number.isFinite(+c.h) ? +c.h : 1, 0.0001, 1),
  };
  if (crop.x + crop.w > 1) crop.x = Math.max(0, 1 - crop.w);
  if (crop.y + crop.h > 1) crop.y = Math.max(0, 1 - crop.h);
  return {
    orientation,
    crop,
    layers: Array.isArray(s.layers) ? s.layers : [],
    resize: s.resize || null,
  };
}

function naturalDims(state, fullW, fullH) {
  return {
    w: Math.max(1, Math.round(state.crop.w * fullW)),
    h: Math.max(1, Math.round(state.crop.h * fullH)),
  };
}

function previewDimsFor(w, h) {
  const scale = Math.min(1, PREVIEW_MAX / Math.max(w, h));
  return {
    w: Math.max(1, Math.round(w * scale)),
    h: Math.max(1, Math.round(h * scale)),
  };
}

function previewOutputDims(state, natural) {
  const r = state.resize || {};
  let w = Math.round(Number(r.width));
  let h = Math.round(Number(r.height));
  if (!Number.isFinite(w) || w < 1) w = natural.w;
  if (!Number.isFinite(h) || h < 1) h = natural.h;
  const factor = Math.min(
    1,
    MAX_OUTPUT_SIDE / w,
    MAX_OUTPUT_SIDE / h,
    Math.sqrt(MAX_OUTPUT_PIXELS / (w * h)),
  );
  if (factor < 1) {
    w = Math.max(1, Math.floor(w * factor));
    h = Math.max(1, Math.floor(h * factor));
  }
  return { w, h };
}

function activeLayers(state) {
  const out = [];
  for (const layer of state.layers) {
    if (!layer || layer.enabled === false) continue;
    const idx = TYPE_INDEX[layer.type];
    const value = Number(layer.value);
    if (idx === undefined || !Number.isFinite(value) || Math.abs(value) < 0.0001) continue;
    out.push({ type: layer.type, index: idx, value: clamp(value, -100, 100) });
    if (out.length >= MAX_LAYERS) break;
  }
  return out;
}

/* ─────────────────────── Capacidades del navegador ─────────────────────── */

async function detectCaps() {
  const c = {
    offscreen: typeof OffscreenCanvas !== 'undefined',
    webgl: false,
    webgl2: false,
    filter: false,
    formats: { png: false, jpeg: false, webp: false },
  };
  if (!c.offscreen) return c;

  try { c.webgl2 = !!new OffscreenCanvas(1, 1).getContext('webgl2'); } catch { /* sin WebGL 2 */ }
  try {
    if (!c.webgl2) c.webgl = !!new OffscreenCanvas(1, 1).getContext('webgl');
    else c.webgl = true;
  } catch { /* sin WebGL */ }

  try {
    const probe = new OffscreenCanvas(2, 2);
    const ctx = probe.getContext('2d');
    c.filter = !!ctx && typeof ctx.filter === 'string';
  } catch { c.filter = false; }

  for (const [key, mime] of Object.entries(MIME)) {
    try {
      const test = new OffscreenCanvas(2, 2);
      const ctx = test.getContext('2d');
      ctx.fillStyle = '#ff5500';
      ctx.fillRect(0, 0, 2, 2);
      const blob = await test.convertToBlob({ type: mime, quality: 0.8 });
      c.formats[key] = !!blob && blob.type === mime;
    } catch {
      c.formats[key] = false;
    }
  }
  return c;
}

function getCaps() {
  if (caps) return Promise.resolve(caps);
  if (!capsPromise) {
    capsPromise = detectCaps().then((c) => {
      caps = c;
      return c;
    });
  }
  return capsPromise;
}

/* ───────────────────────────── WebGL ───────────────────────────────────── */

function buildFragmentSource(isWebGL2) {
  const sampleFn = isWebGL2 ? 'texture' : 'texture2D';
  const body = `
  vec2 outN = vec2(vUV.x, 1.0 - vUV.y);
  vec2 viewN = uCrop.xy + outN * uCrop.zw;
  vec2 srcN = vec2(dot(uInv0, vec3(viewN, 1.0)), dot(uInv1, vec3(viewN, 1.0)));
  vec4 c = ${sampleFn}(uSource, srcN);
  vec3 col = c.rgb;
  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (i < uCount) {
      int t = uTypes[i];
      float v = uValues[i];
      if (v > 0.0001 || v < -0.0001) {
        if (t == 0) {
          col *= (1.0 + v * 0.01);
        } else if (t == 1) {
          col = (col - 0.5) * (1.0 + v * 0.01) + 0.5;
        } else if (t == 2) {
          float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(l), col, 1.0 + v * 0.01);
        } else {
          float k = v * 0.01;
          col = vec3(
            col.r * (1.0 + 0.24 * k),
            col.g * (1.0 + 0.03 * k),
            col.b * (1.0 - 0.24 * k)
          );
        }
        col = clamp(col, 0.0, 1.0);
      }
    }
  }
  float alpha = c.a;
  vec3 rgb;
  if (uFlatten > 0.5) {
    rgb = col * alpha + (1.0 - alpha);
    alpha = 1.0;
  } else {
    rgb = col * alpha;
  }
  `;

  const uniforms = `
  uniform sampler2D uSource;
  uniform vec3 uInv0;
  uniform vec3 uInv1;
  uniform vec4 uCrop;
  uniform float uFlatten;
  uniform int uCount;
  uniform int uTypes[${MAX_LAYERS}];
  uniform float uValues[${MAX_LAYERS}];
  `;

  if (isWebGL2) {
    return `#version 300 es
precision highp float;
in vec2 vUV;
${uniforms}
out vec4 outColor;
void main() {
${body}
  outColor = vec4(rgb, alpha);
}
`;
  }
  return `precision highp float;
varying vec2 vUV;
${uniforms}
void main() {
${body}
  gl_FragColor = vec4(rgb, alpha);
}
`;
}

function buildProgram(gl, isWebGL2) {
  const vsSource = isWebGL2
    ? `#version 300 es
in vec2 aPos;
out vec2 vUV;
void main() {
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`
    : `attribute vec2 aPos;
varying vec2 vUV;
void main() {
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

  const compile = (type, src) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader: ${log}`);
    }
    return shader;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, buildFragmentSource(isWebGL2));
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPos');
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Programa GL: ${log}`);
  }
  return program;
}

function ensureGL() {
  if (glState) return glState.lost ? null : glState;
  if (glFailed || !caps || (!caps.webgl2 && !caps.webgl)) return null;

  try {
    const canvas = new OffscreenCanvas(1, 1);
    const attrs = {
      alpha: true,
      depth: false,
      stencil: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    let gl = null;
    let isWebGL2 = false;
    if (caps.webgl2) {
      gl = canvas.getContext('webgl2', attrs);
      isWebGL2 = !!gl;
    }
    if (!gl) {
      gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
      isWebGL2 = false;
    }
    if (!gl) {
      glFailed = true;
      return null;
    }

    const program = buildProgram(gl, isWebGL2);
    const loc = {};
    for (const name of ['uSource', 'uInv0', 'uInv1', 'uCrop', 'uFlatten', 'uCount', 'uTypes', 'uValues']) {
      loc[name] = gl.getUniformLocation(program, name);
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    const state = {
      canvas,
      gl,
      isWebGL2,
      program,
      loc,
      buffer,
      texture,
      attrs,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxViewport: Array.from(gl.getParameter(gl.MAX_VIEWPORT_DIMS) || [4096, 4096]),
      textureBitmap: null,
      lost: false,
    };

    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      state.lost = true;
      state.textureBitmap = null;
      exportCache = null;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      // Sin restauración manual: a partir de aquí se usa Canvas 2D.
      state.lost = true;
      state.textureBitmap = null;
    });

    glState = state;
    return state;
  } catch (err) {
    console.warn('[Lumen worker] WebGL no disponible; se usará Canvas 2D.', err);
    glFailed = true;
    return null;
  }
}

function uploadTexture(g, bitmap) {
  const gl = g.gl;
  gl.bindTexture(gl.TEXTURE_2D, g.texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (g.isWebGL2) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  const error = gl.getError();
  if (error !== gl.NO_ERROR) throw new Error(`No se pudo subir la textura (${error}).`);
  g.textureBitmap = bitmap;
}

function tryRenderGL(state, inv, crop, targetW, targetH, flatten) {
  if (!glState || glState.lost || !source || glState.textureBitmap !== source.bitmap) return null;
  const g = glState;
  const gl = g.gl;
  if (targetW > g.maxViewport[0] || targetH > g.maxViewport[1]) return null;

  try {
    g.canvas.width = targetW;
    g.canvas.height = targetH;
    if (gl.drawingBufferWidth < targetW || gl.drawingBufferHeight < targetH) return null;

    gl.viewport(0, 0, targetW, targetH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(g.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, g.texture);
    gl.uniform1i(g.loc.uSource, 0);
    gl.uniform3f(g.loc.uInv0, inv[0], inv[1], inv[2]);
    gl.uniform3f(g.loc.uInv1, inv[3], inv[4], inv[5]);
    gl.uniform4f(g.loc.uCrop, crop.x, crop.y, crop.w, crop.h);
    gl.uniform1f(g.loc.uFlatten, flatten ? 1 : 0);

    const active = activeLayers(state);
    const types = new Int32Array(active.length);
    const values = new Float32Array(active.length);
    active.forEach((layer, i) => {
      types[i] = layer.index;
      values[i] = layer.value;
    });
    gl.uniform1i(g.loc.uCount, active.length);
    if (active.length > 0) {
      gl.uniform1iv(g.loc.uTypes, types);
      gl.uniform1fv(g.loc.uValues, values);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error(`Error de dibujo GL (${error}).`);
    return g.canvas;
  } catch (err) {
    console.warn('[Lumen worker] Fallo en render WebGL; se usa Canvas 2D.', err);
    return null;
  }
}

/* ───────────────────────── Canvas 2D (fallback) ───────────────────────── */

function applyTemperaturePixels(data, value) {
  const k = clamp(value, -100, 100) / 100;
  const mr = 1 + 0.24 * k;
  const mg = 1 + 0.03 * k;
  const mb = 1 - 0.24 * k;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = clampByte(data[i] * mr);
    data[i + 1] = clampByte(data[i + 1] * mg);
    data[i + 2] = clampByte(data[i + 2] * mb);
  }
}

/** Último recurso si el navegador no implementa ctx.filter: mismas fórmulas que WebGL. */
function applyLayersToPixels(data, layers) {
  for (const layer of layers) {
    const v = layer.value;
    if (layer.type === 'temperature') {
      applyTemperaturePixels(data, v);
      continue;
    }
    const factor = 1 + v / 100;
    for (let i = 0; i < data.length; i += 4) {
      let r = data[i] / 255;
      let g = data[i + 1] / 255;
      let b = data[i + 2] / 255;
      if (layer.type === 'brightness') {
        r *= factor; g *= factor; b *= factor;
      } else if (layer.type === 'contrast') {
        r = (r - 0.5) * factor + 0.5; g = (g - 0.5) * factor + 0.5; b = (b - 0.5) * factor + 0.5;
      } else if (layer.type === 'saturation') {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = l + (r - l) * factor; g = l + (g - l) * factor; b = l + (b - l) * factor;
      }
      data[i] = clampByte(r * 255);
      data[i + 1] = clampByte(g * 255);
      data[i + 2] = clampByte(b * 255);
    }
  }
}

function flattenOnWhite(srcCanvas, targetW, targetH) {
  const out = new OffscreenCanvas(targetW, targetH);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(srcCanvas, 0, 0);
  return out;
}

function render2D(state, inv, crop, targetW, targetH, flatten, useFilter) {
  const bitmap = source.bitmap;
  const w0 = source.width;
  const h0 = source.height;
  const forward = invertAffine(inv);

  const base = new OffscreenCanvas(targetW, targetH);
  const bctx = base.getContext('2d', { willReadFrequently: false });
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';

  // Transformación source-px → salida-px aplicando orientación, recorte y tamaño.
  // El aplanado sobre blanco (JPEG) se hace al final, después de los ajustes,
  // igual que en el shader WebGL: así una zona transparente no altera su color
  // de fondo al aplicar brillo, contraste o temperatura.
  const sx = targetW / crop.w;
  const sy = targetH / crop.h;
  const a = (sx * forward[0]) / w0;
  const c = (sx * forward[1]) / h0;
  const e = sx * (forward[2] - crop.x);
  const b = (sy * forward[3]) / w0;
  const d = (sy * forward[4]) / h0;
  const f = sy * (forward[5] - crop.y);

  bctx.save();
  bctx.setTransform(a, b, c, d, e, f);
  bctx.drawImage(bitmap, 0, 0, w0, h0);
  bctx.restore();

  const finish = (canvas) => ({
    canvas: flatten ? flattenOnWhite(canvas, targetW, targetH) : canvas,
    engine: 'Canvas 2D',
  });

  const layers = activeLayers(state);
  if (layers.length === 0) return finish(base);

  if (!useFilter) {
    const imageData = bctx.getImageData(0, 0, targetW, targetH);
    applyLayersToPixels(imageData.data, layers);
    bctx.putImageData(imageData, 0, 0);
    return finish(base);
  }

  let current = base;
  let workCanvas = null;
  let wctx = null;

  for (const layer of layers) {
    if (layer.type === 'temperature') {
      // El canal de temperatura se aplica por píxel para conservar el alfa.
      const cctx = current.getContext('2d');
      const imageData = cctx.getImageData(0, 0, targetW, targetH);
      applyTemperaturePixels(imageData.data, layer.value);
      cctx.putImageData(imageData, 0, 0);
      continue;
    }

    const factor = 1 + layer.value / 100;
    const fn = layer.type === 'brightness' ? 'brightness'
      : layer.type === 'contrast' ? 'contrast'
        : layer.type === 'saturation' ? 'saturate' : null;
    if (!fn) continue;

    if (!workCanvas) {
      workCanvas = new OffscreenCanvas(targetW, targetH);
      wctx = workCanvas.getContext('2d');
    }
    wctx.save();
    wctx.setTransform(1, 0, 0, 1, 0, 0);
    wctx.globalAlpha = 1;
    wctx.globalCompositeOperation = 'source-over';
    wctx.filter = 'none';
    wctx.clearRect(0, 0, targetW, targetH);
    wctx.filter = `${fn}(${factor.toFixed(5)})`;
    wctx.drawImage(current, 0, 0);
    wctx.restore();

    const tmp = current;
    current = workCanvas;
    workCanvas = tmp;
    wctx = workCanvas.getContext('2d');
  }

  return finish(current);
}

/* ───────────────────────────── Carga de imagen ─────────────────────────── */

async function loadImage(msg) {
  await getCaps();
  if (!caps.offscreen) {
    throw new Error('Este navegador no admite OffscreenCanvas, necesario para procesar imágenes en segundo plano.');
  }

  let bitmap = null;
  const blob = new Blob([msg.buffer], { type: msg.mime || '' });
  // premultiplyAlpha:'none' conserva los colores rectos para poder subirlos a
  // WebGL sin oscurecer los bordes semitransparentes (el fallo clásico de alfa).
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  } catch {
    try {
      bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none' });
    } catch {
      try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch {
        try {
          bitmap = await createImageBitmap(blob);
        } catch {
          throw new Error('No se pudo decodificar la imagen. Prueba con un archivo PNG, JPEG o WebP válido.');
        }
      }
    }
  }
  if (!bitmap || !bitmap.width || !bitmap.height) {
    throw new Error('La imagen no tiene dimensiones válidas.');
  }

  let engine = 'Canvas 2D';
  const g = ensureGL();
  if (g && bitmap.width <= g.maxTextureSize && bitmap.height <= g.maxTextureSize
    && bitmap.width * bitmap.height <= MAX_OUTPUT_PIXELS) {
    try {
      uploadTexture(g, bitmap);
      engine = g.isWebGL2 ? 'WebGL 2' : 'WebGL';
    } catch (err) {
      console.warn('[Lumen worker] No se pudo preparar la textura WebGL; se usará Canvas 2D.', err);
      g.textureBitmap = null;
      engine = 'Canvas 2D';
    }
  }

  const previous = source;
  source = {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    name: msg.name || 'imagen',
    size: msg.size || blob.size,
    mime: msg.mime || blob.type || '',
  };
  if (previous && previous.bitmap !== bitmap) {
    try { previous.bitmap.close(); } catch { /* ya cerrado */ }
  }
  exportCache = null;

  return {
    width: source.width,
    height: source.height,
    engine,
    filter: caps.filter,
    formats: caps.formats,
  };
}

/* ───────────────────────────── Vista previa ────────────────────────────── */

async function handleRender(msg) {
  if (!source) throw new Error('No hay ninguna imagen cargada.');
  await getCaps();

  const state = normalizeState(msg.state);
  const cropMode = !!msg.cropMode;
  const w0 = source.width;
  const h0 = source.height;
  const [fullW, fullH] = orientedDims(state.orientation, w0, h0);
  const inv = invertAffine(state.orientation);

  let crop;
  let outW;
  let outH;
  let natural;
  if (cropMode) {
    crop = { x: 0, y: 0, w: 1, h: 1 };
    natural = { w: fullW, h: fullH };
    outW = fullW;
    outH = fullH;
  } else {
    crop = state.crop;
    natural = naturalDims(state, fullW, fullH);
    const out = previewOutputDims(state, natural);
    outW = out.w;
    outH = out.h;
  }
  const preview = previewDimsFor(outW, outH);

  let canvas = null;
  let engine = '';
  const glCanvas = tryRenderGL(state, inv, crop, preview.w, preview.h, false);
  if (glCanvas) {
    canvas = glCanvas;
    engine = glState.isWebGL2 ? 'WebGL 2' : 'WebGL';
  } else {
    const res = render2D(state, inv, crop, preview.w, preview.h, false, caps.filter);
    canvas = res.canvas;
    engine = res.engine;
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(canvas);
  } catch (err) {
    if (engine.startsWith('WebGL')) {
      // Copia de seguridad si el navegador no permite tomar un bitmap del lienzo GL.
      const copy = new OffscreenCanvas(preview.w, preview.h);
      copy.getContext('2d').drawImage(canvas, 0, 0);
      bitmap = await createImageBitmap(copy);
    } else {
      throw err;
    }
  }

  return {
    bitmap,
    meta: {
      width: preview.w,
      height: preview.h,
      finalWidth: outW,
      finalHeight: outH,
      fullWidth: fullW,
      fullHeight: fullH,
      naturalWidth: natural.w,
      naturalHeight: natural.h,
      engine,
      cropMode,
    },
  };
}

/* ───────────────────────────── Exportación ─────────────────────────────── */

async function handleExport(msg) {
  if (!source) throw new Error('No hay ninguna imagen cargada.');
  await getCaps();

  const format = msg.format;
  const mime = MIME[format];
  if (!mime) throw new Error('Formato de exportación no válido.');
  if (!caps.formats[format]) throw new Error('Este navegador no puede exportar en ese formato.');

  const key = msg.key || '';
  const mode = msg.mode === 'download' ? 'download' : 'estimate';

  // Reutiliza la última estimación si coincide exactamente con la petición.
  if (exportCache && exportCache.key === key && exportCache.format === format) {
    const cached = exportCache;
    if (mode === 'download') {
      exportCache = null;
      return { ...cached.meta, buffer: cached.buffer, cached: true };
    }
    return { ...cached.meta, cached: true };
  }

  const state = normalizeState(msg.state);
  const inv = invertAffine(state.orientation);

  const rw = Math.round(Number(state.resize && state.resize.width));
  const rh = Math.round(Number(state.resize && state.resize.height));
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw < 1 || rh < 1) {
    throw new Error('Las dimensiones de salida no son válidas.');
  }
  if (rw > MAX_OUTPUT_SIDE || rh > MAX_OUTPUT_SIDE) {
    throw new Error(`El lado mayor no puede superar ${MAX_OUTPUT_SIDE} px.`);
  }
  if (rw * rh > MAX_OUTPUT_PIXELS) {
    throw new Error(`La salida no puede superar ${MAX_OUTPUT_PIXELS / 1_000_000} megapíxeles.`);
  }

  const flatten = format === 'jpeg';
  const quality = format === 'png' ? undefined : clamp(Number(msg.quality ?? 0.9), 0.01, 1);
  const blobOptions = format === 'png' ? { type: mime } : { type: mime, quality };

  let canvas = null;
  let engine = '';
  const glCanvas = tryRenderGL(state, inv, state.crop, rw, rh, flatten);
  if (glCanvas) {
    canvas = glCanvas;
    engine = glState.isWebGL2 ? 'WebGL 2' : 'WebGL';
  } else {
    const res = render2D(state, inv, state.crop, rw, rh, flatten, caps.filter);
    canvas = res.canvas;
    engine = res.engine;
  }

  let blob;
  if (engine.startsWith('WebGL')) {
    // El búfer WebGL está premultiplicado; se pasa por un lienzo 2D para que el
    // codificador reciba valores alfa rectos y colores exactos (PNG/WebP).
    const copy = new OffscreenCanvas(rw, rh);
    const cctx = copy.getContext('2d');
    if (flatten) {
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, rw, rh);
    }
    cctx.drawImage(canvas, 0, 0);
    blob = await copy.convertToBlob(blobOptions);
  } else {
    blob = await canvas.convertToBlob(blobOptions);
  }
  if (!blob) throw new Error('No se pudo codificar el archivo.');

  const buffer = await blob.arrayBuffer();
  const meta = {
    size: buffer.byteLength,
    type: blob.type || mime,
    width: rw,
    height: rh,
    engine,
  };

  if (mode === 'download') {
    exportCache = null;
    return { ...meta, buffer };
  }
  exportCache = { key, format, buffer, meta };
  return { ...meta, cached: false };
}

/* ───────────────────────────── Mensajería ──────────────────────────────── */

async function processMessage(msg) {
  const id = msg.id;

  try {
    switch (msg.type) {
      case 'init': {
        const c = await getCaps();
        self.postMessage({
          id,
          ok: true,
          caps: c,
          engine: c.webgl2 ? 'WebGL 2' : c.webgl ? 'WebGL' : 'Canvas 2D',
        });
        return;
      }
      case 'load': {
        const result = await loadImage(msg);
        self.postMessage({ id, ok: true, ...result });
        return;
      }
      case 'render': {
        const result = await handleRender(msg);
        self.postMessage(
          { id, ok: true, ...result.meta, bitmap: result.bitmap },
          [result.bitmap],
        );
        return;
      }
      case 'export': {
        const result = await handleExport(msg);
        if (result.buffer) {
          self.postMessage({ id, ok: true, ...result }, [result.buffer]);
        } else {
          self.postMessage({ id, ok: true, ...result });
        }
        return;
      }
      default:
        throw new Error('Operación no soportada por el worker.');
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  }
}

// Las peticiones se encadenan: vista previa, estimación y exportación comparten
// el mismo lienzo WebGL y el mismo estado del worker. Así una estimación o una
// carga nueva nunca pueden pisar un render que todavía se está copiando.
let jobQueue = Promise.resolve();

self.onmessage = (event) => {
  const msg = event.data || {};
  if (!msg.id) return;
  jobQueue = jobQueue
    .then(() => processMessage(msg))
    .catch((err) => console.error('[Lumen worker] Error inesperado en la cola:', err));
};
