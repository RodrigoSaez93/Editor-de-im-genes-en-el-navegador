/* ══════════════════════════════════════════════════════════════════════════
   Lumen · Editor de imágenes — lógica de la aplicación
   Todo el procesamiento pesado vive en js/worker.js. Aquí solo hay estado,
   interfaz, geometría del recorte y coordinación de la vista previa.
   ══════════════════════════════════════════════════════════════════════════ */

const MAX_LAYERS = 16;
const MAX_SIDE = 12000;
const MAX_PIXELS = 80_000_000;
const LARGE_PIXELS = 20_000_000;
const MIN_ZOOM = 0.03;
const MAX_ZOOM = 8;
const ZOOM_STEPS = [0.05, 0.075, 0.1, 0.125, 0.167, 0.2, 0.25, 0.33, 0.4, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const TAU = Math.PI * 2;

const IDENTITY = [1, 0, 0, 0, 1, 0];

/** Operaciones de orientación en espacio normalizado de la vista (u, v). */
const OP = {
  rotateCw: [0, -1, 1, 1, 0, 0],
  rotateCcw: [0, 1, 0, -1, 0, 1],
  flipH: [-1, 0, 1, 0, 1, 0],
  flipV: [1, 0, 0, 0, -1, 1],
};

const ASPECT_SWAP = {
  free: 'free',
  original: 'original',
  '1:1': '1:1',
  '4:3': '3:4',
  '3:4': '4:3',
  '3:2': '2:3',
  '2:3': '3:2',
  '16:9': '9:16',
  '9:16': '16:9',
  '4:5': '5:4',
  '5:4': '4:5',
};

const ASPECT_RATIO = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '4:5': 4 / 5,
  '5:4': 5 / 4,
};

const LAYER_META = {
  brightness: {
    label: 'Brillo',
    icon: 'sun',
    desc: 'Aclara u oscurece toda la imagen.',
    defaultValue: 15,
  },
  contrast: {
    label: 'Contraste',
    icon: 'contrast',
    desc: 'Separa las luces de las sombras.',
    defaultValue: 15,
  },
  saturation: {
    label: 'Saturación',
    icon: 'droplet',
    desc: 'Intensifica o apaga los colores.',
    defaultValue: 20,
  },
  temperature: {
    label: 'Temperatura',
    icon: 'thermometer',
    desc: 'Enfría o calienta la paleta de color.',
    defaultValue: 20,
  },
};

const FORMAT_LABEL = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' };
const FORMAT_MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXT_BY_TYPE = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/* ───────────────────────────── Iconografía ─────────────────────────────── */

const ICONS = {
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  rotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  rotateCw: '<path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  flipH: '<path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3"/><path d="M12 20v2"/><path d="M12 14v2"/><path d="M12 8v2"/><path d="M12 2v2"/>',
  flipV: '<path d="M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3"/><path d="M21 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3"/><path d="M4 12H2"/><path d="M10 12H8"/><path d="M16 12h-2"/><path d="M22 12h-2"/>',
  resize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  unlink: '<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="m5.17 11.75-1.72 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><path d="M8 2v3"/><path d="M2 8h3"/><path d="M16 22v-3"/><path d="M22 16h-3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  contrast: '<circle cx="12" cy="12" r="10"/><path d="M12 18a6 6 0 0 0 0-12Z" fill="currentColor" stroke="none"/>',
  droplet: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  thermometer: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
  layers: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M8 12h.01"/>',
  alertCircle: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  zoomIn: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6"/><path d="M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/>',
};

function svgIcon(name, extraClass = '') {
  return `<svg class="ico ${extraClass}" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.dataset.icon;
    if (name && ICONS[name]) el.innerHTML = svgIcon(name);
  });
}

/* ───────────────────────────── Utilidades ──────────────────────────────── */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(v, 0, 1);

const nf0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fmtInt(n) {
  return nf0.format(Math.round(Number(n) || 0));
}

function fmtMP(pixels) {
  const mp = pixels / 1e6;
  if (mp >= 100) return `${nf0.format(mp)} MP`;
  if (mp >= 10) return `${nf1.format(mp)} MP`;
  return `${nf2.format(mp)} MP`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${nf1.format(bytes / 1024)} KB`;
  return `${nf2.format(bytes / 1048576)} MB`;
}

function signed(v) {
  return `${v > 0 ? '+' : ''}${v}`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function pctForValue(v) {
  return `${(((v + 100) / 200) * 100).toFixed(1)}%`;
}

/* ───────────────────────── Estado e historial ──────────────────────────── */

const state = {
  crop: { x: 0, y: 0, w: 1, h: 1, aspect: 'free' },
  orientation: IDENTITY.slice(),
  resize: { width: 1, height: 1, linked: true },
  layers: [],
};

const history = { entries: [], index: -1 };

const ui = {
  hasImage: false,
  loadingFile: false,
  loadingShowTimer: null,
  loadToken: 0,
  imageEpoch: 0,
  source: null,
  caps: null,
  engineName: '',
  formats: { png: true, jpeg: true, webp: true },
  selectedLayerId: null,
  tab: 'adjust',
  cropMode: false,
  cropBackup: null,
  draftCrop: null,
  draftAspect: 'free',
  cropDrag: null,
  cropHover: null,
  cropOverlayReady: false,
  orientedFull: null,
  preview: null,
  previewW: 0,
  previewH: 0,
  previewFinalW: 0,
  previewFinalH: 0,
  previewKey: null,
  previewMode: null,
  previewInFlight: false,
  previewNeeds: false,
  previewTimer: null,
  previewJob: 0,
  previewErrorShown: false,
  view: { fit: true, zoom: 1, panX: 0, panY: 0 },
  pointerPan: null,
  drawer: null,
  exportSettings: { format: 'png', jpeg: 90, webp: 90 },
  estimate: { key: null, status: 'idle', size: null, type: null, width: 0, height: 0, error: null },
  estimateTimer: null,
  estimateSeq: 0,
  exporting: false,
  resizeDraft: null,
  resizeReturnFocus: null,
};

let layerSeq = 0;
let stageCtx = null;
let stageSize = { w: 0, h: 0, dpr: 1 };
let checkerPattern = null;
let dragDepth = 0;

function cloneState(s = state) {
  return {
    crop: { ...s.crop },
    orientation: s.orientation.slice(),
    resize: { ...s.resize },
    layers: s.layers.map((layer) => ({ ...layer })),
  };
}

function composeOrientation(left, right) {
  // Devuelve right ∘ left (aplicar left y después right).
  return [
    right[0] * left[0] + right[1] * left[3],
    right[0] * left[1] + right[1] * left[4],
    right[0] * left[2] + right[1] * left[5] + right[2],
    right[3] * left[0] + right[4] * left[3],
    right[3] * left[1] + right[4] * left[4],
    right[3] * left[2] + right[4] * left[5] + right[5],
  ];
}

function orientedDims(m = state.orientation, w0 = ui.source.width, h0 = ui.source.height) {
  return Math.abs(m[0]) < 0.5 ? [h0, w0] : [w0, h0];
}

function getFullDims(orientation = state.orientation) {
  const [w, h] = orientedDims(orientation, ui.source.width, ui.source.height);
  return { w, h };
}

function swapAspectKey(key) {
  return ASPECT_SWAP[key] || key;
}

function transformCropRect(crop, op, swapAspect = false) {
  const corners = [
    [crop.x, crop.y],
    [crop.x + crop.w, crop.y],
    [crop.x, crop.y + crop.h],
    [crop.x + crop.w, crop.y + crop.h],
  ].map(([u, v]) => [op[0] * u + op[1] * v + op[2], op[3] * u + op[4] * v + op[5]]);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  let x = clamp(minX, 0, 1);
  let y = clamp(minY, 0, 1);
  let w = clamp(Math.max(...xs) - minX, 0.0001, 1 - x);
  let h = clamp(Math.max(...ys) - minY, 0.0001, 1 - y);
  if (x + w > 1) w = Math.max(0.0001, 1 - x);
  if (y + h > 1) h = Math.max(0.0001, 1 - y);
  return {
    x, y, w, h,
    aspect: swapAspect ? swapAspectKey(crop.aspect || 'free') : (crop.aspect || 'free'),
  };
}

function rawNaturalDims(crop = state.crop, orientation = state.orientation) {
  const full = getFullDims(orientation);
  return {
    w: Math.max(1, Math.round(crop.w * full.w)),
    h: Math.max(1, Math.round(crop.h * full.h)),
  };
}

function getNaturalDims() {
  return rawNaturalDims();
}

function limitNatural(w, h) {
  const factor = Math.min(1, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
  if (factor >= 1) return { w: Math.round(w), h: Math.round(h) };
  return {
    w: Math.max(1, Math.floor(w * factor)),
    h: Math.max(1, Math.floor(h * factor)),
  };
}

function getSelectedLayer() {
  return state.layers.find((layer) => layer.id === ui.selectedLayerId) || null;
}

function ensureSelection() {
  if (ui.selectedLayerId && state.layers.some((layer) => layer.id === ui.selectedLayerId)) return;
  ui.selectedLayerId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
}

function statesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pushHistory(label, iconName, detail = '', options = {}) {
  const snap = cloneState();
  const cur = history.entries[history.index];
  if (cur && statesEqual(cur.state, snap)) {
    refreshTopbar();
    renderHistory(false);
    return false;
  }
  const now = Date.now();
  const truncated = history.index < history.entries.length - 1;
  if (!truncated && options.coalesceKey && cur && cur.coalesceKey === options.coalesceKey && now - cur.time < 900) {
    history.entries[history.index] = {
      ...cur, label, icon: iconName, detail, state: snap, time: now,
    };
    refreshTopbar();
    renderHistory(false);
    return true;
  }
  history.entries = history.entries.slice(0, history.index + 1);
  history.entries.push({
    label, icon: iconName, detail, state: snap, time: now, coalesceKey: options.coalesceKey || null,
  });
  history.index = history.entries.length - 1;
  if (history.entries.length > 120) {
    history.entries.shift();
    history.index -= 1;
  }
  refreshTopbar();
  renderHistory(true);
  return true;
}

/* ─────────────────────── Referencias del DOM y worker ──────────────────── */

const els = {};
let bridge = null;

function cacheEls() {
  const ids = [
    'app', 'brand-btn', 'topbar-file', 'file-name', 'file-sub', 'large-badge', 'engine-pill', 'engine-label',
    'undo-btn', 'redo-btn', 'open-btn', 'mobile-layers-btn', 'mobile-panels-btn', 'file-input',
    'sidebar-left', 'sidebar-right', 'sidebar-scrim', 'layers-count', 'clear-layers-btn', 'large-note',
    'large-note-text', 'layers-list', 'history-count', 'history-list', 'stage-toolbar', 'toolbar-normal',
    'toolbar-crop', 'crop-btn', 'rotate-left-btn', 'rotate-right-btn', 'flip-h-btn', 'flip-v-btn',
    'resize-btn', 'resize-btn-label', 'crop-aspect', 'crop-rotate-left-btn', 'crop-rotate-right-btn',
    'crop-flip-h-btn', 'crop-flip-v-btn', 'crop-reset-btn', 'crop-cancel-btn', 'crop-apply-btn',
    'stage', 'stage-canvas', 'crop-hint', 'processing-pill', 'processing-label', 'stage-info',
    'zoom-controls', 'zoom-out', 'zoom-label', 'zoom-in', 'zoom-fit', 'hero', 'hero-open-btn',
    'hero-sample-btn', 'stage-loading', 'stage-loading-text', 'tab-adjust', 'tab-export',
    'adjust-tab-count', 'panel-adjust', 'panel-export', 'add-grid', 'layer-editor', 'adjust-empty',
    'format-grid', 'quality-block', 'export-quality', 'quality-value', 'quality-note', 'png-note',
    'weight-card', 'weight-status', 'weight-value', 'weight-meta', 'export-btn', 'resize-modal',
    'resize-close-btn', 'resize-width', 'resize-height', 'resize-link-btn', 'resize-presets',
    'resize-summary', 'resize-scale', 'resize-error', 'resize-error-text', 'resize-natural-btn',
    'resize-cancel-btn', 'resize-apply-btn', 'drop-overlay', 'toasts',
  ];
  ids.forEach((id) => {
    const key = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    els[key] = document.getElementById(id);
  });
  els.canvas = els.stageCanvas;
}

/**
 * Crea el worker. Primero intenta cargar js/worker.js (servido por HTTP).
 * Si el archivo se abre directamente con file://, Chrome bloquea el script
 * externo del worker; en ese caso se usa la copia incrustada en index.html
 * mediante un Blob, de modo que el editor también funciona con doble clic.
 */
function createWorker() {
  try {
    return new Worker('js/worker.js');
  } catch (err) {
    const inline = document.getElementById('lumen-worker-src');
    const source = inline ? inline.textContent : '';
    if (!source.trim()) throw err;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    // El worker ya habrá arrancado mucho antes de este tiempo; así no queda el Blob vivo.
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return worker;
  }
}

class WorkerBridge {
  constructor() {
    this.worker = createWorker();
    this.pending = new Map();
    this.nextId = 1;
    this.dead = false;
    this.worker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || !msg.id) return;
      const job = this.pending.get(msg.id);
      if (!job) return;
      this.pending.delete(msg.id);
      if (msg.ok) job.resolve(msg);
      else job.reject(new Error(msg.error || 'Error del procesador de imagen.'));
    });
    this.worker.addEventListener('error', (event) => {
      console.error('[Lumen] Error en el worker:', event.message || event);
      this.dead = true;
      const error = new Error('El procesador de imagen se detuvo inesperadamente.');
      for (const job of this.pending.values()) job.reject(error);
      this.pending.clear();
    });
  }

  request(type, payload = {}, transfer = []) {
    if (this.dead) return Promise.reject(new Error('El procesador de imagen no está disponible.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ id, type, ...payload }, transfer);
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }
}

/* ───────────────────────── Motor / notificaciones ──────────────────────── */

function updateEngine(name) {
  if (!name) return;
  ui.engineName = name;
  const isGL = /webgl/i.test(name);
  els.enginePill.dataset.engine = isGL ? 'webgl' : 'canvas';
  els.engineLabel.textContent = name;
  const how = isGL ? 'renderizado en un Web Worker' : (ui.caps && ui.caps.filter ? 'filtros de Canvas 2D en un Web Worker' : 'renderizado por píxel en un Web Worker');
  els.enginePill.title = `${name} · ${how}`;
  els.enginePill.setAttribute('aria-label', `Motor: ${name}, ${how}`);
}

function setEngineError(message) {
  els.enginePill.dataset.engine = 'error';
  els.engineLabel.textContent = 'Sin motor';
  els.enginePill.title = message || 'No se pudo iniciar el procesador de imagen.';
  els.enginePill.setAttribute('aria-label', 'Sin motor de procesamiento');
}

function toast(message, type = 'info', timeout = 3800) {
  const node = document.createElement('div');
  node.className = `toast is-${type}`;
  node.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const iconName = type === 'error' ? 'alertCircle' : type === 'success' ? 'checkCircle' : 'info';
  const iconWrap = document.createElement('span');
  iconWrap.dataset.icon = iconName;
  iconWrap.innerHTML = svgIcon(iconName);
  const text = document.createElement('div');
  text.textContent = message;
  node.append(iconWrap, text);
  els.toasts.appendChild(node);
  while (els.toasts.children.length > 4) els.toasts.firstElementChild.remove();
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 230);
  }, timeout);
}

/* ───────────────────────── Carga de imágenes ───────────────────────────── */

function setLoading(on, text) {
  if (text) els.stageLoadingText.textContent = text;
  clearTimeout(ui.loadingShowTimer);
  if (on) {
    const wasLoading = ui.loadingFile;
    ui.loadingFile = true;
    if (!wasLoading) {
      els.stageLoading.hidden = true;
      ui.loadingShowTimer = setTimeout(() => {
        if (ui.loadingFile) els.stageLoading.hidden = false;
      }, 90);
    }
  } else {
    ui.loadingFile = false;
    els.stageLoading.hidden = true;
  }
  refreshTopbar();
  syncInert();
  updateProcessingUI();
}

async function loadFile(file) {
  if (!file) return;
  if (ui.cropMode) {
    toast('Termina o cancela el recorte antes de abrir otra imagen.', 'info');
    return;
  }
  const name = file.name || 'imagen';
  const type = file.type || '';
  if (!(type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(name))) {
    toast('Ese archivo no parece ser una imagen compatible. Usa PNG, JPEG o WebP.', 'error');
    return;
  }
  if (file.size > 300 * 1024 * 1024) {
    toast('La imagen supera los 300 MB y podría no caber en la memoria del navegador.', 'error', 5200);
    return;
  }
  if (!bridge || bridge.dead) {
    toast('El procesador de imagen no está disponible. Recarga la página para volver a intentarlo.', 'error', 5200);
    setLoading(false);
    return;
  }
  if (!els.resizeModal.hidden) closeResizeModal();
  closeDrawers();

  const token = ++ui.loadToken;
  setLoading(true, 'Leyendo imagen…');
  try {
    const buffer = await file.arrayBuffer();
    if (token !== ui.loadToken) return;
    setLoading(true, file.size > 10 * 1024 * 1024 ? 'Decodificando imagen grande en el worker…' : 'Preparando imagen…');
    const res = await bridge.request('load', {
      name,
      mime: type,
      size: file.size || buffer.byteLength,
      buffer,
    }, [buffer]);
    if (token !== ui.loadToken) return;
    onImageLoaded(res, { name, size: file.size || buffer.byteLength, mime: type });
  } catch (err) {
    if (token === ui.loadToken) {
      console.error(err);
      toast(err && err.message ? err.message : 'No se pudo abrir la imagen.', 'error', 5200);
    }
  } finally {
    if (token === ui.loadToken) setLoading(false);
  }
}

async function loadSample() {
  if (ui.cropMode || ui.loadingFile) return;
  closeDrawers();
  setLoading(true, 'Creando imagen de muestra…');
  try {
    const blob = await generateSampleImage();
    const file = new File([blob], 'dunas-de-ambar.jpg', { type: 'image/jpeg' });
    await loadFile(file);
  } catch (err) {
    console.error(err);
    setLoading(false);
    toast('No se pudo crear la imagen de muestra.', 'error');
  }
}

function onImageLoaded(res, fileInfo) {
  ui.imageEpoch += 1;
  ui.previewJob += 1;

  if (ui.preview) {
    try { ui.preview.close(); } catch { /* sin problema */ }
    ui.preview = null;
  }
  ui.previewW = 0;
  ui.previewH = 0;
  ui.previewFinalW = 0;
  ui.previewFinalH = 0;
  ui.previewKey = null;
  ui.previewMode = null;
  ui.previewInFlight = false;
  ui.previewNeeds = false;
  ui.previewErrorShown = false;
  clearTimeout(ui.previewTimer);
  ui.previewTimer = null;
  clearTimeout(ui.estimateTimer);
  ui.estimateTimer = null;
  ui.estimateSeq += 1;
  if (!els.resizeModal.hidden) closeResizeModal();
  ui.exporting = false;

  ui.hasImage = true;
  ui.source = {
    name: fileInfo.name || res.name || 'imagen',
    size: fileInfo.size || res.size || 0,
    width: res.width,
    height: res.height,
  };
  ui.formats = {
    png: !!(res.formats && res.formats.png),
    jpeg: !!(res.formats && res.formats.jpeg),
    webp: !!(res.formats && res.formats.webp),
  };
  ensureSupportedFormat();
  ui.estimate = { key: null, status: 'idle', size: null, type: null, width: 0, height: 0, error: null };
  ui.selectedLayerId = null;
  ui.cropMode = false;
  ui.cropBackup = null;
  ui.cropDrag = null;
  ui.cropHover = null;
  ui.cropOverlayReady = false;
  ui.orientedFull = getFullDims(IDENTITY);

  state.crop = { x: 0, y: 0, w: 1, h: 1, aspect: 'free' };
  state.orientation = IDENTITY.slice();
  state.layers = [];
  const lim = limitNatural(res.width, res.height);
  state.resize = { width: lim.w, height: lim.h, linked: true };

  history.entries = [{
    label: 'Imagen original',
    icon: 'image',
    detail: `${fmtInt(res.width)} × ${fmtInt(res.height)} px · ${fmtMP(res.width * res.height)}`,
    state: cloneState(),
    time: Date.now(),
    coalesceKey: null,
  }];
  history.index = 0;

  ui.view.fit = true;
  ui.view.zoom = 1;
  ui.view.panX = 0;
  ui.view.panY = 0;

  closeDrawers();
  els.app.classList.remove('is-empty', 'is-panning');
  els.app.classList.add('has-image');
  els.stageToolbar.hidden = false;
  els.stageInfo.hidden = false;
  els.zoomControls.hidden = false;
  els.topbarFile.hidden = false;
  els.toolbarNormal.hidden = false;
  els.toolbarCrop.hidden = true;
  els.cropHint.hidden = true;
  els.cropAspect.value = 'free';
  els.canvas.style.cursor = '';

  if (res.engine) updateEngine(res.engine);
  refreshFileInfo();
  ensureSelection();
  renderLayers();
  renderLayerEditor();
  renderHistory(true);
  refreshTopbar();
  refreshToolbar();
  refreshStageInfo();
  syncInert();
  setTab('adjust');
  fitView();
  drawStage();
  schedulePreview(0);

  if (lim.w !== res.width || lim.h !== res.height) {
    toast(`La imagen supera el límite de salida; se ajustó a ${fmtInt(lim.w)} × ${fmtInt(lim.h)} px.`, 'info', 5200);
  }
}

function refreshFileInfo() {
  if (!ui.hasImage || !ui.source) return;
  const src = ui.source;
  const pixels = src.width * src.height;
  const large = pixels > LARGE_PIXELS;
  els.topbarFile.hidden = false;
  els.fileName.textContent = src.name;
  els.fileName.title = src.name;
  els.fileSub.textContent = `${fmtInt(src.width)} × ${fmtInt(src.height)} px · ${fmtMP(pixels)}${src.size ? ` · ${formatBytes(src.size)}` : ''}`;
  els.largeBadge.hidden = !large;
  els.largeNote.hidden = !large;
  if (large) {
    els.largeNoteText.textContent = `${fmtMP(pixels)} · Procesando en worker para no bloquear la interfaz.`;
  }
}

/* Genera una imagen de muestra original (atardecer sobre dunas) sin salir del navegador. */
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateSampleImage() {
  return new Promise((resolve, reject) => {
    const W = 2400;
    const H = 1600;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    const rand = mulberry32(20261222);

    // Cielo
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#0b1836');
    sky.addColorStop(0.22, '#272652');
    sky.addColorStop(0.44, '#6f3862');
    sky.addColorStop(0.60, '#c95c5e');
    sky.addColorStop(0.72, '#f2945d');
    sky.addColorStop(0.84, '#ffd18b');
    sky.addColorStop(1, '#f6a160');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);

    // Estrellas
    for (let i = 0; i < 170; i++) {
      const x = rand() * W;
      const y = rand() * H * 0.34;
      const alpha = 0.15 + rand() * 0.55;
      g.fillStyle = `rgba(255,237,215,${alpha.toFixed(3)})`;
      g.beginPath();
      g.arc(x, y, 0.7 + rand() * 1.7, 0, TAU);
      g.fill();
    }

    // Sol y resplandor
    const sunX = W * 0.665;
    const sunY = H * 0.432;
    const sunR = H * 0.092;
    const glow = g.createRadialGradient(sunX, sunY, sunR * 0.2, sunX, sunY, H * 0.54);
    glow.addColorStop(0, 'rgba(255,236,190,0.95)');
    glow.addColorStop(0.18, 'rgba(255,197,120,0.58)');
    glow.addColorStop(0.45, 'rgba(255,140,90,0.22)');
    glow.addColorStop(1, 'rgba(255,120,90,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    const sunGrad = g.createRadialGradient(sunX - sunR * 0.3, sunY - sunR * 0.3, 2, sunX, sunY, sunR);
    sunGrad.addColorStop(0, '#fff8e3');
    sunGrad.addColorStop(1, '#ffd38c');
    g.fillStyle = sunGrad;
    g.beginPath();
    g.arc(sunX, sunY, sunR, 0, TAU);
    g.fill();

    // Bandas de nubes
    const bands = [
      [sunX - 250, sunY + 34, 430, 19, 'rgba(53,31,79,0.52)'],
      [sunX + 130, sunY + 78, 500, 15, 'rgba(75,37,83,0.46)'],
      [sunX - 430, sunY + 128, 360, 12, 'rgba(255,172,112,0.34)'],
      [sunX + 210, sunY - 138, 310, 9, 'rgba(255,192,142,0.28)'],
      [sunX - 520, sunY - 40, 260, 8, 'rgba(255,174,128,0.24)'],
      [sunX + 50, sunY + 190, 620, 13, 'rgba(255,150,104,0.24)'],
    ];
    for (const [cx, cy, rx, ry, color] of bands) {
      g.fillStyle = color;
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, 0, 0, TAU);
      g.fill();
    }

    // Aves
    const bird = (x, y, s, alpha) => {
      g.strokeStyle = `rgba(24,20,46,${alpha})`;
      g.lineWidth = Math.max(2, s * 0.16);
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x - s, y);
      g.quadraticCurveTo(x - s * 0.45, y - s * 0.58, x, y - s * 0.08);
      g.quadraticCurveTo(x + s * 0.45, y - s * 0.58, x + s, y);
      g.stroke();
    };
    bird(905, 468, 34, 0.72);
    bird(1000, 518, 25, 0.62);
    bird(846, 556, 20, 0.52);
    bird(1096, 436, 18, 0.5);
    bird(1180, 560, 22, 0.45);

    // Montañas lejanas
    g.beginPath();
    g.moveTo(0, H * 0.61);
    const peaks = [
      [170, 0.545], [340, 0.588], [520, 0.505], [705, 0.575], [885, 0.53],
      [1045, 0.588], [1245, 0.555], [1425, 0.598], [1625, 0.535], [1805, 0.582],
      [1985, 0.515], [2185, 0.568], [2400, 0.532],
    ];
    for (const [x, y] of peaks) g.lineTo(x, H * y);
    g.lineTo(W, H);
    g.lineTo(0, H);
    g.closePath();
    const farGrad = g.createLinearGradient(0, H * 0.5, 0, H * 0.75);
    farGrad.addColorStop(0, '#2c2149');
    farGrad.addColorStop(1, '#723a59');
    g.fillStyle = farGrad;
    g.fill();

    // Cordal intermedio con luz cálida
    g.save();
    g.beginPath();
    g.moveTo(0, H * 0.638);
    g.bezierCurveTo(W * 0.14, H * 0.596, W * 0.27, H * 0.582, W * 0.4, H * 0.622);
    g.bezierCurveTo(W * 0.54, H * 0.666, W * 0.63, H * 0.638, W * 0.74, H * 0.592);
    g.bezierCurveTo(W * 0.84, H * 0.55, W * 0.93, H * 0.592, W, H * 0.574);
    g.lineTo(W, H);
    g.lineTo(0, H);
    g.closePath();
    const midGrad = g.createLinearGradient(0, H * 0.57, 0, H);
    midGrad.addColorStop(0, '#f29c68');
    midGrad.addColorStop(0.25, '#d46d57');
    midGrad.addColorStop(0.58, '#983e52');
    midGrad.addColorStop(1, '#5e2949');
    g.fillStyle = midGrad;
    g.fill();
    g.restore();

    // Cresta iluminada de la duna media
    g.save();
    g.beginPath();
    g.moveTo(0, H * 0.638);
    g.bezierCurveTo(W * 0.14, H * 0.596, W * 0.27, H * 0.582, W * 0.4, H * 0.622);
    g.bezierCurveTo(W * 0.54, H * 0.666, W * 0.63, H * 0.638, W * 0.74, H * 0.592);
    g.bezierCurveTo(W * 0.84, H * 0.55, W * 0.93, H * 0.592, W, H * 0.574);
    const ridge = g.createLinearGradient(0, 0, W, 0);
    ridge.addColorStop(0, 'rgba(255,214,166,0)');
    ridge.addColorStop(0.34, 'rgba(255,220,172,0.7)');
    ridge.addColorStop(0.68, 'rgba(255,225,175,0.95)');
    ridge.addColorStop(1, 'rgba(255,190,130,0.2)');
    g.strokeStyle = ridge;
    g.lineWidth = 9;
    g.lineCap = 'round';
    g.shadowColor = 'rgba(255,210,150,0.75)';
    g.shadowBlur = 34;
    g.stroke();
    g.restore();

    // Duna frontal oscura
    g.beginPath();
    g.moveTo(0, H * 0.79);
    g.bezierCurveTo(W * 0.12, H * 0.735, W * 0.26, H * 0.722, W * 0.4, H * 0.765);
    g.bezierCurveTo(W * 0.52, H * 0.805, W * 0.62, H * 0.8, W * 0.74, H * 0.752);
    g.bezierCurveTo(W * 0.84, H * 0.712, W * 0.93, H * 0.722, W, H * 0.698);
    g.lineTo(W, H);
    g.lineTo(0, H);
    g.closePath();
    const frontGrad = g.createLinearGradient(0, H * 0.69, 0, H);
    frontGrad.addColorStop(0, '#33234d');
    frontGrad.addColorStop(0.42, '#1c1730');
    frontGrad.addColorStop(1, '#0b0916');
    g.fillStyle = frontGrad;
    g.fill();

    // Brillo de cresta frontal
    g.save();
    g.beginPath();
    g.moveTo(0, H * 0.79);
    g.bezierCurveTo(W * 0.12, H * 0.735, W * 0.26, H * 0.722, W * 0.4, H * 0.765);
    g.bezierCurveTo(W * 0.52, H * 0.805, W * 0.62, H * 0.8, W * 0.74, H * 0.752);
    g.bezierCurveTo(W * 0.84, H * 0.712, W * 0.93, H * 0.722, W, H * 0.698);
    const rim = g.createLinearGradient(0, 0, W, 0);
    rim.addColorStop(0, 'rgba(255,162,108,0.08)');
    rim.addColorStop(0.48, 'rgba(255,178,120,0.5)');
    rim.addColorStop(0.8, 'rgba(255,192,130,0.35)');
    rim.addColorStop(1, 'rgba(255,160,110,0.12)');
    g.strokeStyle = rim;
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.shadowColor = 'rgba(255,150,100,0.5)';
    g.shadowBlur = 18;
    g.stroke();
    g.restore();

    // Silueta en primer plano
    g.beginPath();
    g.moveTo(0, H * 0.895);
    g.bezierCurveTo(W * 0.14, H * 0.845, W * 0.26, H * 0.86, W * 0.38, H * 0.9);
    g.bezierCurveTo(W * 0.49, H * 0.938, W * 0.56, H, W * 0.64, H);
    g.lineTo(0, H);
    g.closePath();
    g.fillStyle = 'rgba(8,7,17,0.94)';
    g.fill();

    // Grano fotográfico sutil
    for (let i = 0; i < 30000; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const light = rand() < 0.5;
      const a = light ? 0.018 + rand() * 0.035 : 0.025 + rand() * 0.04;
      g.fillStyle = light ? `rgba(255,240,222,${a.toFixed(3)})` : `rgba(0,0,0,${a.toFixed(3)})`;
      const s = 1 + rand() * 1.6;
      g.fillRect(x, y, s, s);
    }

    // Viñeta
    const vig = g.createRadialGradient(W * 0.5, H * 0.47, H * 0.3, W * 0.5, H * 0.5, H * 0.86);
    vig.addColorStop(0, 'rgba(6,5,16,0)');
    vig.addColorStop(1, 'rgba(6,5,16,0.44)');
    g.fillStyle = vig;
    g.fillRect(0, 0, W, H);

    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No se pudo generar la muestra.'));
    }, 'image/jpeg', 0.93);
  });
}

/* ───────────────────── Vista previa y procesamiento ────────────────────── */

function previewKey(mode) {
  return JSON.stringify({
    c: mode ? 'full' : [state.crop.x, state.crop.y, state.crop.w, state.crop.h],
    o: state.orientation,
    r: mode ? null : [state.resize.width, state.resize.height],
    l: state.layers.map((layer) => [layer.type, Math.round(layer.value * 1000) / 1000, layer.enabled ? 1 : 0]),
  });
}

function updateProcessingUI() {
  const show = ui.hasImage && !ui.loadingFile && (ui.previewInFlight || ui.previewNeeds);
  els.processingPill.hidden = !show;
}

function schedulePreview(delay = 28) {
  if (!ui.hasImage) return;
  ui.previewNeeds = true;
  updateProcessingUI();
  clearTimeout(ui.previewTimer);
  ui.previewTimer = setTimeout(() => {
    ui.previewTimer = null;
    pumpPreview();
  }, Math.max(0, delay));
}

function pumpPreview() {
  if (!ui.hasImage || ui.previewInFlight || !ui.previewNeeds) return;

  const mode = ui.cropMode;
  const key = previewKey(mode);
  ui.previewNeeds = false;

  if (ui.preview && ui.previewKey === key && ui.previewMode === mode) {
    updateProcessingUI();
    return;
  }

  const job = ++ui.previewJob;
  const epoch = ui.imageEpoch;
  ui.previewInFlight = true;
  updateProcessingUI();

  bridge.request('render', {
    epoch,
    cropMode: mode,
    state: cloneState(),
  }).then((res) => {
    if (job !== ui.previewJob || epoch !== ui.imageEpoch) {
      try { res.bitmap.close(); } catch { /* nada */ }
      return;
    }
    ui.previewInFlight = false;
    if (res.engine) updateEngine(res.engine);

    if (res.cropMode !== ui.cropMode) {
      try { res.bitmap.close(); } catch { /* nada */ }
      ui.previewNeeds = true;
      return;
    }

    const old = ui.preview;
    ui.preview = res.bitmap;
    ui.previewW = res.width;
    ui.previewH = res.height;
    // El zoom se expresa en píxeles de la salida final (1:1 real), no de la vista previa.
    ui.previewFinalW = res.finalWidth;
    ui.previewFinalH = res.finalHeight;
    ui.previewKey = key;
    ui.previewMode = mode;
    ui.orientedFull = { w: res.fullWidth, h: res.fullHeight };
    if (old && old !== res.bitmap) {
      try { old.close(); } catch { /* nada */ }
    }
    if (mode) ui.cropOverlayReady = true;
    ui.previewErrorShown = false;
    drawStage();
    refreshStageInfo();
  }).catch((err) => {
    if (job !== ui.previewJob || epoch !== ui.imageEpoch) return;
    ui.previewInFlight = false;
    console.error(err);
    if (!ui.previewErrorShown) {
      ui.previewErrorShown = true;
      toast(err && err.message ? err.message : 'No se pudo actualizar la vista previa.', 'error', 5000);
    }
  }).finally(() => {
    if (job !== ui.previewJob || epoch !== ui.imageEpoch) return;
    updateProcessingUI();
    if (ui.previewNeeds && !ui.previewTimer) pumpPreview();
  });
}

function refreshAfterStateChange(previewDelay = 0) {
  ensureSelection();
  refreshTopbar();
  renderLayers();
  renderLayerEditor();
  renderHistory(false);
  refreshToolbar();
  refreshStageInfo();
  invalidateEstimate();
  schedulePreview(previewDelay);
}

/* ───────────────────────── Interfaz: barra y capas ─────────────────────── */

function isMobileLayout() {
  return window.matchMedia('(max-width: 1240px)').matches;
}

function syncInert() {
  const lockSidebars = ui.loadingFile || ui.cropMode;
  // En móvil los paneles son cajones fuera de pantalla: si están cerrados
  // no deben recibir foco ni ser leídos por tecnologías de asistencia.
  const mobile = isMobileLayout();
  els.sidebarLeft.inert = lockSidebars || (mobile && ui.drawer !== 'left');
  els.sidebarRight.inert = lockSidebars || (mobile && ui.drawer !== 'right');
  els.stageToolbar.inert = ui.loadingFile;
}

function refreshTopbar() {
  const noEdit = !ui.hasImage || ui.cropMode || ui.loadingFile;
  els.undoBtn.disabled = noEdit || history.index <= 0;
  els.redoBtn.disabled = noEdit || history.index >= history.entries.length - 1;
  els.openBtn.disabled = ui.cropMode || ui.loadingFile;
  els.mobileLayersBtn.disabled = !ui.hasImage || ui.cropMode || ui.loadingFile;
  els.mobilePanelsBtn.disabled = !ui.hasImage || ui.cropMode || ui.loadingFile;
}

function refreshToolbar() {
  if (!ui.hasImage) return;
  const out = state.resize;
  els.resizeBtnLabel.textContent = `${fmtInt(out.width)} × ${fmtInt(out.height)}`;
}

function refreshStageInfo() {
  if (!ui.hasImage) {
    els.stageInfo.hidden = true;
    return;
  }
  const out = state.resize;
  const src = ui.source;
  els.stageInfo.hidden = false;
  els.stageInfo.innerHTML = `${svgIcon('image')}<span>Salida <strong>${fmtInt(out.width)} × ${fmtInt(out.height)} px</strong> · ${fmtMP(out.width * out.height)}</span><span class="info-extra">· original ${fmtInt(src.width)} × ${fmtInt(src.height)} px</span>`;
}

function renderHistory(scrollTop = false) {
  if (!history.entries.length) {
    els.historyList.innerHTML = '';
    els.historyCount.textContent = '0';
    return;
  }
  els.historyCount.textContent = String(history.entries.length);
  const rows = history.entries.map((entry, idx) => {
    const cls = idx === history.index ? 'is-current' : (idx > history.index ? 'is-future' : '');
    return `<li>
      <button type="button" class="history-item ${cls}" data-history-index="${idx}" ${idx === history.index ? 'aria-current="step"' : ''} title="Volver a: ${escapeHtml(entry.label)}">
        <span class="history-rail"><span class="history-dot">${svgIcon(entry.icon)}</span></span>
        <span class="history-text">
          <span class="history-label">${escapeHtml(entry.label)}</span>
          <span class="history-detail">${escapeHtml(entry.detail || '')}</span>
        </span>
      </button>
    </li>`;
  }).reverse().join('');
  els.historyList.innerHTML = rows;
  if (scrollTop) {
    els.historyList.scrollTop = 0;
  } else {
    const current = $('.history-item.is-current', els.historyList);
    if (current) current.scrollIntoView({ block: 'nearest' });
  }
}

function goToHistory(index) {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  if (index < 0 || index >= history.entries.length || index === history.index) return;
  history.index = index;
  const snap = cloneState(history.entries[index].state);
  state.crop = snap.crop;
  state.orientation = snap.orientation;
  state.resize = snap.resize;
  state.layers = snap.layers;
  ensureSelection();
  refreshAfterStateChange(0);
}

function undo() {
  goToHistory(history.index - 1);
}

function redo() {
  goToHistory(history.index + 1);
}

function renderLayers() {
  const count = state.layers.length;
  els.layersCount.textContent = String(count);
  els.adjustTabCount.textContent = String(count);
  els.adjustTabCount.hidden = count === 0;
  els.clearLayersBtn.hidden = count === 0;

  $$('.add-layer-btn', els.addGrid).forEach((btn) => {
    btn.disabled = count >= MAX_LAYERS;
    btn.title = count >= MAX_LAYERS ? `Máximo ${MAX_LAYERS} capas: elimina alguna para añadir otra` : `Añadir capa de ${LAYER_META[btn.dataset.add].label.toLowerCase()}`;
  });

  if (count === 0) {
    els.layersList.innerHTML = `<div class="layer-empty">${svgIcon('layers')}<span>Aún no hay capas.<br>Añade un ajuste desde el panel derecho.</span></div>`;
    return;
  }

  els.layersList.innerHTML = state.layers.map((layer, i) => {
    const meta = LAYER_META[layer.type];
    const selected = layer.id === ui.selectedLayerId;
    const orderNote = i === 0 ? 'Se aplica primero' : (i === count - 1 ? 'Se aplica al final' : `Paso ${i + 1} de ${count}`);
    return `<div class="layer-card ${selected ? 'is-selected' : ''} ${layer.enabled ? '' : 'is-off'}" data-layer-id="${layer.id}" data-type="${layer.type}">
      <div class="layer-main">
        <button type="button" class="layer-select" data-action="select-layer" aria-label="Seleccionar capa ${escapeHtml(layer.name)}" aria-pressed="${selected}">
          <span class="layer-order">${String(i + 1).padStart(2, '0')}</span>
          <span class="type-icon">${svgIcon(meta.icon)}</span>
          <span class="layer-name">${escapeHtml(layer.name)}</span>
          <span class="layer-val" data-layer-val="${layer.id}">${signed(layer.value)}</span>
        </button>
        <button type="button" class="switch" role="switch" aria-checked="${layer.enabled}" aria-label="${layer.enabled ? 'Desactivar' : 'Activar'} capa ${escapeHtml(layer.name)}" title="${layer.enabled ? 'Desactivar capa' : 'Activar capa'}" data-action="toggle-layer"></button>
      </div>
      ${selected ? `<div class="layer-extra" title="${orderNote}">
        <button type="button" class="mini-text-btn" data-action="move-up" ${i === 0 ? 'disabled' : ''} title="Aplicar antes">${svgIcon('chevronUp')} Subir</button>
        <button type="button" class="mini-text-btn" data-action="move-down" ${i === count - 1 ? 'disabled' : ''} title="Aplicar después">${svgIcon('chevronDown')} Bajar</button>
        <span class="layer-extra-spacer"></span>
        <button type="button" class="mini-text-btn mini-text-danger" data-action="delete-layer" title="Eliminar capa">${svgIcon('trash')} Eliminar</button>
      </div>` : ''}
    </div>`;
  }).join('');
}

function renderLayerEditor() {
  const layer = getSelectedLayer();
  if (!layer) {
    els.layerEditor.hidden = true;
    els.layerEditor.innerHTML = '';
    els.adjustEmpty.hidden = false;
    return;
  }
  const meta = LAYER_META[layer.type];
  els.adjustEmpty.hidden = true;
  els.layerEditor.hidden = false;
  els.layerEditor.innerHTML = `<div class="editor-card ${layer.enabled ? '' : 'is-disabled'}" data-type="${layer.type}" data-layer-id="${layer.id}">
    <div class="editor-head">
      <span class="type-icon">${svgIcon(meta.icon)}</span>
      <div class="editor-title">
        <strong>${escapeHtml(layer.name)}</strong>
        <span>Capa de ajuste</span>
      </div>
      <div class="value-field">
        <input id="layer-value-input" type="number" inputmode="numeric" min="-100" max="100" step="1" value="${layer.value}" aria-label="Valor de ${escapeHtml(layer.name)}" ${layer.enabled ? '' : 'disabled'}>
        <span class="value-unit">%</span>
      </div>
    </div>
    <div class="editor-body">
      <p class="editor-desc">${meta.desc}</p>
      <div class="editor-controls">
        <input class="range" id="layer-value-range" type="range" min="-100" max="100" step="1" value="${layer.value}" style="--pct:${pctForValue(layer.value)}" aria-label="Ajustar ${escapeHtml(layer.name)}" ${layer.enabled ? '' : 'disabled'}>
        <div class="range-marks" aria-hidden="true"><span>-100</span><span>0</span><span>+100</span></div>
      </div>
      <div class="editor-foot">
        <span class="editor-state ${layer.enabled ? '' : 'is-off'}">${svgIcon(layer.enabled ? 'eye' : 'eyeOff')} ${layer.enabled ? 'Capa activa' : 'Capa desactivada'}</span>
        <button type="button" class="link-like" data-action="reset-layer" title="Volver a 0" ${layer.enabled ? '' : 'disabled'}>${svgIcon('rotateCcw')} Restablecer</button>
      </div>
    </div>
  </div>`;
}

function nextLayerName(type) {
  const base = LAYER_META[type].label;
  const used = new Set(state.layers.map((layer) => layer.name));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

function addLayer(type) {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  const meta = LAYER_META[type];
  if (!meta) return;
  if (state.layers.length >= MAX_LAYERS) {
    toast(`Puedes usar hasta ${MAX_LAYERS} capas de ajuste. Elimina alguna para añadir otra.`, 'info');
    return;
  }
  const layer = {
    id: `layer-${++layerSeq}`,
    type,
    name: nextLayerName(type),
    value: meta.defaultValue,
    enabled: true,
  };
  state.layers.push(layer);
  ui.selectedLayerId = layer.id;
  pushHistory(`Añadir capa ${layer.name}`, meta.icon, `${layer.name} ${signed(layer.value)}`);
  refreshAfterStateChange(0);
}

function selectLayer(id) {
  if (ui.selectedLayerId === id) return;
  if (!state.layers.some((layer) => layer.id === id)) return;
  ui.selectedLayerId = id;
  renderLayers();
  renderLayerEditor();
}

function toggleLayer(id) {
  const layer = state.layers.find((item) => item.id === id);
  if (!layer || ui.cropMode || ui.loadingFile) return;
  layer.enabled = !layer.enabled;
  ui.selectedLayerId = id;
  pushHistory(`${layer.enabled ? 'Activar' : 'Desactivar'} capa ${layer.name}`, 'eye', layer.enabled ? 'Visible en la composición' : 'Oculta sin eliminar');
  refreshAfterStateChange(0);
}

function deleteLayer(id) {
  const index = state.layers.findIndex((item) => item.id === id);
  if (index < 0 || ui.cropMode || ui.loadingFile) return;
  const [removed] = state.layers.splice(index, 1);
  if (ui.selectedLayerId === id) {
    const next = state.layers[Math.min(index, state.layers.length - 1)];
    ui.selectedLayerId = next ? next.id : null;
  }
  pushHistory(`Eliminar capa ${removed.name}`, 'trash', 'La imagen original no cambia');
  refreshAfterStateChange(0);
}

function moveLayer(id, delta) {
  const index = state.layers.findIndex((item) => item.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= state.layers.length || ui.cropMode || ui.loadingFile) return;
  const layer = state.layers[index];
  [state.layers[index], state.layers[target]] = [state.layers[target], state.layers[index]];
  pushHistory(`Mover capa ${layer.name}`, delta < 0 ? 'chevronUp' : 'chevronDown', delta < 0 ? 'Se aplica antes' : 'Se aplica después');
  refreshAfterStateChange(0);
}

function clearLayers() {
  if (!state.layers.length || ui.cropMode || ui.loadingFile) return;
  state.layers = [];
  ui.selectedLayerId = null;
  pushHistory('Quitar todas las capas', 'trash', 'Ajustes restablecidos');
  refreshAfterStateChange(0);
}

function resetSelectedLayer() {
  const layer = getSelectedLayer();
  if (!layer || ui.cropMode || ui.loadingFile) return;
  const prev = history.entries[history.index]?.state.layers.find((item) => item.id === layer.id);
  if (layer.value === 0 && prev && prev.value === 0) return;
  layer.value = 0;
  pushHistory(`Restablecer ${layer.name}`, 'rotateCcw', `${layer.name} 0`);
  refreshAfterStateChange(0);
}

function updateLayerValueDisplay(layer) {
  const node = els.layersList.querySelector(`[data-layer-val="${layer.id}"]`);
  if (node) node.textContent = signed(layer.value);
}

/* ───────────────────────────── Ajustes (sliders) ───────────────────────── */

function handleLayerEditorInput(event) {
  const layer = getSelectedLayer();
  if (!layer || !layer.enabled || ui.cropMode) return;
  const target = event.target;
  if (target.id === 'layer-value-range') {
    const v = clamp(Math.round(Number(target.value) || 0), -100, 100);
    layer.value = v;
    const num = $('#layer-value-input', els.layerEditor);
    if (num) num.value = String(v);
    target.style.setProperty('--pct', pctForValue(v));
    updateLayerValueDisplay(layer);
    schedulePreview(18);
  } else if (target.id === 'layer-value-input') {
    const raw = target.value.trim();
    if (raw === '' || raw === '-') return;
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    const v = clamp(Math.round(num), -100, 100);
    layer.value = v;
    const range = $('#layer-value-range', els.layerEditor);
    if (range) {
      range.value = String(v);
      range.style.setProperty('--pct', pctForValue(v));
    }
    updateLayerValueDisplay(layer);
    schedulePreview(70);
  }
}

function handleLayerEditorChange(event) {
  const layer = getSelectedLayer();
  if (!layer || ui.cropMode) return;
  const target = event.target;
  if (target.id !== 'layer-value-range' && target.id !== 'layer-value-input') return;

  const snapLayer = history.entries[history.index]?.state.layers.find((item) => item.id === layer.id);
  const prev = snapLayer ? snapLayer.value : layer.value;
  let value;
  if (target.id === 'layer-value-input') {
    const raw = String(target.value).trim();
    if (raw === '' || raw === '-') value = prev;
    else {
      const num = Number(raw);
      value = Number.isFinite(num) ? Math.round(num) : prev;
    }
  } else {
    const num = Number(target.value);
    value = Number.isFinite(num) ? Math.round(num) : layer.value;
  }
  value = clamp(value, -100, 100);
  layer.value = value;

  const range = $('#layer-value-range', els.layerEditor);
  const input = $('#layer-value-input', els.layerEditor);
  if (range) {
    range.value = String(value);
    range.style.setProperty('--pct', pctForValue(value));
  }
  if (input) input.value = String(value);
  updateLayerValueDisplay(layer);

  if (prev !== value) {
    pushHistory(`Ajustar ${layer.name}`, LAYER_META[layer.type].icon, `${layer.name} ${signed(value)}`, { coalesceKey: `adjust:${layer.id}` });
    renderLayers();
    invalidateEstimate();
  }
}

/* ─────────────────────── Recorte: modo y geometría ─────────────────────── */

function parseAspectRatio(key, dims) {
  if (key === 'free') return null;
  if (key === 'original') return dims.w / dims.h;
  return ASPECT_RATIO[key] || dims.w / dims.h;
}

function aspectLabel(key) {
  if (key === 'original') return 'Original';
  if (key === 'free') return 'Libre';
  return key;
}

function centeredCropForAspect(key) {
  const dims = getFullDims();
  const pxAspect = parseAspectRatio(key, dims);
  if (pxAspect == null) return { x: ui.draftCrop.x, y: ui.draftCrop.y, w: ui.draftCrop.w, h: ui.draftCrop.h };
  const rN = (pxAspect * dims.h) / dims.w;
  let w;
  let h;
  if (rN >= 1) {
    w = 1;
    h = 1 / rN;
  } else {
    h = 1;
    w = rN;
  }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

function cropDetail(crop, orientation = state.orientation) {
  const full = getFullDims(orientation);
  const w = Math.max(1, Math.round(crop.w * full.w));
  const h = Math.max(1, Math.round(crop.h * full.h));
  const aspect = crop.aspect && crop.aspect !== 'free' ? ` · ${aspectLabel(crop.aspect)}` : '';
  return `${fmtInt(w)} × ${fmtInt(h)} px${aspect}`;
}

function enterCropMode() {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  closeDrawers();
  ui.cropMode = true;
  ui.cropBackup = cloneState();
  ui.draftCrop = { x: state.crop.x, y: state.crop.y, w: state.crop.w, h: state.crop.h };
  ui.draftAspect = state.crop.aspect || 'free';
  ui.cropDrag = null;
  ui.cropHover = null;
  ui.cropOverlayReady = false;
  ui.orientedFull = getFullDims();
  els.cropAspect.value = Object.prototype.hasOwnProperty.call(ASPECT_SWAP, ui.draftAspect) ? ui.draftAspect : 'free';
  ui.draftAspect = els.cropAspect.value;

  els.app.classList.add('is-cropping');
  els.toolbarNormal.hidden = true;
  els.toolbarCrop.hidden = false;
  els.cropHint.hidden = false;
  els.canvas.style.cursor = 'crosshair';
  syncInert();
  refreshTopbar();
  fitView();
  schedulePreview(0);
}

function exitCropUI() {
  ui.cropMode = false;
  ui.cropBackup = null;
  ui.cropDrag = null;
  ui.cropHover = null;
  ui.cropOverlayReady = false;
  els.app.classList.remove('is-cropping');
  els.toolbarNormal.hidden = false;
  els.toolbarCrop.hidden = true;
  els.cropHint.hidden = true;
  els.canvas.style.cursor = '';
  syncInert();
}

function applyCrop() {
  if (!ui.cropMode) return;
  const backup = ui.cropBackup;
  const d = ui.draftCrop;
  const x = clamp(d.x, 0, 1);
  const y = clamp(d.y, 0, 1);
  const newCrop = {
    x,
    y,
    w: clamp(d.w, 0.0001, 1 - x),
    h: clamp(d.h, 0.0001, 1 - y),
    aspect: ui.draftAspect || 'free',
  };

  const orientationChanged = !!backup && !statesEqual(backup.orientation, state.orientation);
  const cropChanged = !backup
    || Math.abs(backup.crop.x - newCrop.x) > 1e-6
    || Math.abs(backup.crop.y - newCrop.y) > 1e-6
    || Math.abs(backup.crop.w - newCrop.w) > 1e-6
    || Math.abs(backup.crop.h - newCrop.h) > 1e-6
    || (backup.crop.aspect || 'free') !== newCrop.aspect;
  const changed = orientationChanged || cropChanged;

  const oldNatural = backup ? rawNaturalDims(backup.crop, backup.orientation) : null;
  state.crop = newCrop;
  const newNatural = rawNaturalDims();
  if (oldNatural && (oldNatural.w !== newNatural.w || oldNatural.h !== newNatural.h)) {
    const lim = limitNatural(newNatural.w, newNatural.h);
    state.resize.width = lim.w;
    state.resize.height = lim.h;
  }

  exitCropUI();
  if (changed) {
    const label = orientationChanged ? 'Recorte y orientación' : 'Recorte';
    pushHistory(label, 'crop', cropDetail(state.crop));
  }
  fitView();
  refreshAfterStateChange(0);
}

function cancelCrop() {
  if (!ui.cropMode) return;
  if (ui.cropBackup) {
    const backup = cloneState(ui.cropBackup);
    state.crop = backup.crop;
    state.orientation = backup.orientation;
    state.resize = backup.resize;
    state.layers = backup.layers;
  }
  exitCropUI();
  ensureSelection();
  fitView();
  refreshAfterStateChange(0);
}

function resetCropDraft() {
  if (!ui.cropMode) return;
  ui.draftAspect = 'free';
  els.cropAspect.value = 'free';
  ui.draftCrop = { x: 0, y: 0, w: 1, h: 1 };
  ui.cropDrag = null;
  fitView();
}

function handleAspectChange() {
  if (!ui.cropMode) return;
  const value = els.cropAspect.value;
  if (!Object.prototype.hasOwnProperty.call(ASPECT_SWAP, value)) return;
  ui.draftAspect = value;
  if (value !== 'free') {
    const c = centeredCropForAspect(value);
    ui.draftCrop = { x: c.x, y: c.y, w: c.w, h: c.h };
  }
  drawStage();
}

function applyOrientationInCrop(kind) {
  if (!ui.cropMode) return;
  const op = OP[kind];
  if (!op) return;
  const rotate = kind === 'rotateCw' || kind === 'rotateCcw';
  state.orientation = composeOrientation(state.orientation, op);
  const nextCrop = transformCropRect(ui.draftCrop, op, false);
  ui.draftCrop = { x: nextCrop.x, y: nextCrop.y, w: nextCrop.w, h: nextCrop.h };
  if (rotate) {
    ui.draftAspect = swapAspectKey(ui.draftAspect);
    els.cropAspect.value = ui.draftAspect;
  }
  ui.orientedFull = getFullDims();
  ui.cropOverlayReady = false;
  ui.cropDrag = null;
  ui.cropHover = null;
  schedulePreview(0);
  drawStage();
}

function applyOrientation(kind) {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  const op = OP[kind];
  if (!op) return;
  const oldNatural = rawNaturalDims();
  const rotate = kind === 'rotateCw' || kind === 'rotateCcw';
  state.orientation = composeOrientation(state.orientation, op);
  state.crop = transformCropRect(state.crop, op, rotate);
  const newNatural = rawNaturalDims();
  if (oldNatural.w !== newNatural.w || oldNatural.h !== newNatural.h) {
    const lim = limitNatural(newNatural.w, newNatural.h);
    state.resize.width = lim.w;
    state.resize.height = lim.h;
  }
  const labels = {
    rotateCw: ['Rotar 90° a la derecha', 'rotateCw', 'Giro horario'],
    rotateCcw: ['Rotar 90° a la izquierda', 'rotateCcw', 'Giro antihorario'],
    flipH: ['Voltear horizontal', 'flipH', 'Espejo horizontal'],
    flipV: ['Voltear vertical', 'flipV', 'Espejo vertical'],
  };
  const [label, iconName, detail] = labels[kind];
  pushHistory(label, iconName, detail);
  refreshAfterStateChange(0);
}

/* ───────────────────── Recorte: punteros y dibujo ──────────────────────── */

function getDraftCropPx(imgRect) {
  const c = ui.draftCrop;
  return {
    x: imgRect.x + c.x * imgRect.w,
    y: imgRect.y + c.y * imgRect.h,
    w: c.w * imgRect.w,
    h: c.h * imgRect.h,
  };
}

function cropHitTest(px, py, imgRect) {
  if (!imgRect) return null;
  const r = getDraftCropPx(imgRect);
  const small = Math.min(r.w, r.h) < 52;
  const cornerT = small ? Math.max(8, Math.min(r.w, r.h) * 0.32) : 22;
  const edgeT = Math.min(15, cornerT * 0.75);
  const pts = {
    nw: [r.x, r.y],
    ne: [r.x + r.w, r.y],
    se: [r.x + r.w, r.y + r.h],
    sw: [r.x, r.y + r.h],
    n: [r.x + r.w / 2, r.y],
    e: [r.x + r.w, r.y + r.h / 2],
    s: [r.x + r.w / 2, r.y + r.h],
    w: [r.x, r.y + r.h / 2],
  };
  let best = null;
  for (const [key, [x, y]] of Object.entries(pts)) {
    const isCorner = key.length === 2;
    const dist = Math.hypot(px - x, py - y);
    const threshold = isCorner ? cornerT : edgeT;
    const score = dist - (isCorner ? 4 : 0);
    if (dist <= threshold && (!best || score < best.score)) best = { key, score };
  }
  if (best) return best.key;
  if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return 'move';
  return null;
}

function cropCursorFor(hit) {
  if (!hit) return 'crosshair';
  if (hit === 'move') return 'move';
  if (hit === 'nw' || hit === 'se') return 'nwse-resize';
  if (hit === 'ne' || hit === 'sw') return 'nesw-resize';
  if (hit === 'n' || hit === 's') return 'ns-resize';
  return 'ew-resize';
}

function computeCropDrag(drag, nxRaw, nyRaw) {
  const nx = clamp(nxRaw, 0, 1);
  const ny = clamp(nyRaw, 0, 1);
  const o = drag.orig;
  const rect = drag.rect;
  const dims = ui.orientedFull || getFullDims();
  const pxAspect = parseAspectRatio(ui.draftAspect, dims);
  const rN = pxAspect == null ? null : (pxAspect * dims.h) / dims.w;
  const minW = clamp(28 / rect.w, 0.003, 0.5);
  const minH = clamp(28 / rect.h, 0.003, 0.5);
  const unchanged = () => ({ x: o.x, y: o.y, w: o.w, h: o.h });

  if (drag.mode === 'move') {
    return {
      x: clamp(o.x + (nx - drag.startN.x), 0, Math.max(0, 1 - o.w)),
      y: clamp(o.y + (ny - drag.startN.y), 0, Math.max(0, 1 - o.h)),
      w: o.w,
      h: o.h,
    };
  }

  if (drag.mode === 'new') {
    const ax = drag.anchor.x;
    const ay = drag.anchor.y;
    if (rN == null) {
      let x = Math.min(ax, nx);
      let y = Math.min(ay, ny);
      let w = Math.abs(nx - ax);
      let h = Math.abs(ny - ay);
      if (w < minW) {
        w = Math.min(minW, nx >= ax ? 1 - ax : ax);
        x = nx >= ax ? ax : ax - w;
      }
      if (h < minH) {
        h = Math.min(minH, ny >= ay ? 1 - ay : ay);
        y = ny >= ay ? ay : ay - h;
      }
      return { x, y, w, h };
    }
    const dirX = nx >= ax ? 1 : -1;
    const dirY = ny >= ay ? 1 : -1;
    const maxW = dirX > 0 ? 1 - ax : ax;
    const maxH = dirY > 0 ? 1 - ay : ay;
    const maxWFinal = Math.min(maxW, maxH * rN);
    if (maxWFinal <= 0.0002) return unchanged();
    const wantW = Math.min(Math.abs(nx - ax), Math.abs(ny - ay) * rN, maxWFinal);
    const minWForBox = Math.min(Math.max(minW, minH * rN), maxWFinal);
    let w = Math.max(wantW, minWForBox);
    let h = w / rN;
    if (h > maxH) {
      h = maxH;
      w = h * rN;
    }
    return { x: dirX > 0 ? ax : ax - w, y: dirY > 0 ? ay : ay - h, w, h };
  }

  // Redimensionar con tiradores
  const hnd = drag.handle;
  if (rN == null) {
    const dx = nx - drag.startN.x;
    const dy = ny - drag.startN.y;
    let l = o.x;
    let t = o.y;
    let r = o.x + o.w;
    let b = o.y + o.h;
    switch (hnd) {
      case 'nw':
        l = clamp(l + dx, 0, r - minW); t = clamp(t + dy, 0, b - minH); break;
      case 'ne':
        r = clamp(r + dx, l + minW, 1); t = clamp(t + dy, 0, b - minH); break;
      case 'se':
        r = clamp(r + dx, l + minW, 1); b = clamp(b + dy, t + minH, 1); break;
      case 'sw':
        l = clamp(l + dx, 0, r - minW); b = clamp(b + dy, t + minH, 1); break;
      case 'n':
        t = clamp(t + dy, 0, b - minH); break;
      case 's':
        b = clamp(b + dy, t + minH, 1); break;
      case 'w':
        l = clamp(l + dx, 0, r - minW); break;
      case 'e':
        r = clamp(r + dx, l + minW, 1); break;
      default: break;
    }
    return { x: l, y: t, w: r - l, h: b - t };
  }

  const hasW = hnd.includes('w');
  const hasE = hnd.includes('e');
  const hasN = hnd.includes('n');
  const hasS = hnd.includes('s');

  if (hnd.length === 2) {
    // Esquinas: el vértice opuesto queda fijo.
    const ax = hasW ? o.x + o.w : o.x;
    const ay = hasN ? o.y + o.h : o.y;
    const dirX = hasE ? 1 : -1;
    const dirY = hasS ? 1 : -1;
    const maxW = dirX > 0 ? 1 - ax : ax;
    const maxH = dirY > 0 ? 1 - ay : ay;
    const maxWFinal = Math.min(maxW, maxH * rN);
    if (maxWFinal <= 0.0002) return unchanged();
    const wantW = Math.max(0, dirX > 0 ? nx - ax : ax - nx);
    const wantH = Math.max(0, dirY > 0 ? ny - ay : ay - ny);
    let w = Math.min(wantW, wantH * rN, maxWFinal);
    const minWForBox = Math.min(Math.max(minW, minH * rN), maxWFinal);
    w = Math.max(w, minWForBox);
    let h = w / rN;
    if (h > maxH) {
      h = maxH;
      w = h * rN;
    }
    return { x: dirX > 0 ? ax : ax - w, y: dirY > 0 ? ay : ay - h, w, h };
  }

  if (hnd === 'e' || hnd === 'w') {
    // Bordes horizontales: el borde opuesto queda fijo y el alto se centra.
    const anchorX = hnd === 'e' ? o.x : o.x + o.w;
    const dir = hnd === 'e' ? 1 : -1;
    const centerY = o.y + o.h / 2;
    const maxW = dir > 0 ? 1 - anchorX : anchorX;
    const maxH = 2 * Math.min(centerY, 1 - centerY);
    const maxWFinal = Math.min(maxW, maxH * rN);
    if (maxWFinal <= 0.0002) return unchanged();
    const wantW = Math.max(0, dir > 0 ? nx - anchorX : anchorX - nx);
    let w = Math.min(wantW, maxWFinal);
    const minWForBox = Math.min(Math.max(minW, minH * rN), maxWFinal);
    w = Math.max(w, minWForBox);
    let h2 = w / rN;
    if (h2 > maxH) {
      h2 = maxH;
      w = h2 * rN;
    }
    return { x: dir > 0 ? anchorX : anchorX - w, y: centerY - h2 / 2, w, h: h2 };
  }

  // Bordes verticales: el borde opuesto queda fijo y el ancho se centra.
  const anchorY = hnd === 's' ? o.y : o.y + o.h;
  const dir = hnd === 's' ? 1 : -1;
  const centerX = o.x + o.w / 2;
  const maxH = dir > 0 ? 1 - anchorY : anchorY;
  const maxW = 2 * Math.min(centerX, 1 - centerX);
  const maxHFinal = Math.min(maxH, maxW / rN);
  if (maxHFinal <= 0.0002) return unchanged();
  const wantH = Math.max(0, dir > 0 ? ny - anchorY : anchorY - ny);
  let h2 = Math.min(wantH, maxHFinal);
  const minHForBox = Math.min(Math.max(minH, minW / rN), maxHFinal);
  h2 = Math.max(h2, minHForBox);
  let w = h2 * rN;
  if (w > maxW) {
    w = maxW;
    h2 = w / rN;
  }
  return { x: centerX - w / 2, y: dir > 0 ? anchorY : anchorY - h2, w, h: h2 };
}

/* ───────────────────────────── Lienzo / zoom ───────────────────────────── */

function computeFitZoom() {
  if (!ui.preview || !stageSize.w || !stageSize.h) return 1;
  const minSide = Math.min(stageSize.w, stageSize.h);
  const pad = ui.cropMode ? Math.max(30, minSide * 0.08) : Math.max(20, minSide * 0.055);
  const aw = Math.max(40, stageSize.w - pad * 2);
  const ah = Math.max(40, stageSize.h - pad * 2);
  return Math.min(1, aw / ui.previewFinalW, ah / ui.previewFinalH);
}

function getEffectiveZoom() {
  return ui.view.fit ? computeFitZoom() : ui.view.zoom;
}

function clampPanFor(zoom, x, y) {
  const sw = stageSize.w;
  const sh = stageSize.h;
  const dw = ui.previewFinalW * zoom;
  const dh = ui.previewFinalH * zoom;
  const keepX = Math.min(72, sw * 0.25);
  const keepY = Math.min(72, sh * 0.25);
  const limX = Math.max(0, (dw + sw) / 2 - keepX);
  const limY = Math.max(0, (dh + sh) / 2 - keepY);
  return { x: clamp(x, -limX, limX), y: clamp(y, -limY, limY) };
}

function getImageRect() {
  if (!ui.preview) return null;
  const zoom = getEffectiveZoom();
  const baseX = ui.view.fit ? 0 : ui.view.panX;
  const baseY = ui.view.fit ? 0 : ui.view.panY;
  const pan = clampPanFor(zoom, baseX, baseY);
  const dw = ui.previewFinalW * zoom;
  const dh = ui.previewFinalH * zoom;
  return {
    x: stageSize.w / 2 + pan.x - dw / 2,
    y: stageSize.h / 2 + pan.y - dh / 2,
    w: dw,
    h: dh,
    zoom,
  };
}

function getCheckerPattern() {
  if (checkerPattern) return checkerPattern;
  const c = document.createElement('canvas');
  c.width = 20;
  c.height = 20;
  const g = c.getContext('2d');
  g.fillStyle = '#151922';
  g.fillRect(0, 0, 20, 20);
  g.fillStyle = 'rgba(255,255,255,0.065)';
  g.fillRect(0, 0, 10, 10);
  g.fillRect(10, 10, 10, 10);
  checkerPattern = stageCtx.createPattern(c, 'repeat');
  return checkerPattern;
}

function roundRectPath(g, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.arcTo(x + w, y, x + w, y + rr, rr);
  g.lineTo(x + w, y + h - rr);
  g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  g.lineTo(x + rr, y + h);
  g.arcTo(x, y + h, x, y + h - rr, rr);
  g.lineTo(x, y + rr);
  g.arcTo(x, y, x + rr, y, rr);
  g.closePath();
}

function drawCropOverlay(imgRect) {
  const g = stageCtx;
  const sw = stageSize.w;
  const sh = stageSize.h;
  const r = getDraftCropPx(imgRect);

  // Oscurecer solo el exterior del recorte.
  g.save();
  g.beginPath();
  g.rect(imgRect.x, imgRect.y, imgRect.w, imgRect.h);
  g.rect(r.x, r.y, r.w, r.h);
  g.fillStyle = 'rgba(6,8,12,0.68)';
  g.fill('evenodd');
  g.restore();

  // Cuadrícula de tercios.
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  g.strokeStyle = 'rgba(255,255,255,0.27)';
  g.lineWidth = 1;
  g.beginPath();
  for (let i = 1; i <= 2; i++) {
    const gx = Math.round(r.x + (r.w * i) / 3) + 0.5;
    const gy = Math.round(r.y + (r.h * i) / 3) + 0.5;
    g.moveTo(gx, r.y);
    g.lineTo(gx, r.y + r.h);
    g.moveTo(r.x, gy);
    g.lineTo(r.x + r.w, gy);
  }
  g.stroke();
  g.restore();

  // Marco.
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 10;
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 1.5;
  g.strokeRect(r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5);
  g.restore();

  const active = ui.cropDrag ? ui.cropDrag.handle : ui.cropHover;
  const cornerLen = Math.min(22, Math.max(8, Math.min(r.w, r.h) * 0.24));

  // Esquinas en L.
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 4;
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 6;
  g.shadowOffsetY = 1;
  const corners = [
    { h: 'nw', x: r.x, y: r.y, sx: 1, sy: 1 },
    { h: 'ne', x: r.x + r.w, y: r.y, sx: -1, sy: 1 },
    { h: 'se', x: r.x + r.w, y: r.y + r.h, sx: -1, sy: -1 },
    { h: 'sw', x: r.x, y: r.y + r.h, sx: 1, sy: -1 },
  ];
  for (const c of corners) {
    g.strokeStyle = active === c.h ? '#ffb454' : '#ffffff';
    g.beginPath();
    g.moveTo(c.x + c.sx * cornerLen, c.y);
    g.lineTo(c.x, c.y);
    g.lineTo(c.x, c.y + c.sy * cornerLen);
    g.stroke();
  }

  // Tiradores centrales de los bordes.
  g.shadowBlur = 4;
  g.shadowOffsetY = 0;
  g.lineCap = 'round';
  const bars = [
    { h: 'n', x: r.x + r.w / 2, y: r.y, w: 22, hgt: 4, horiz: true },
    { h: 's', x: r.x + r.w / 2, y: r.y + r.h, w: 22, hgt: 4, horiz: true },
    { h: 'w', x: r.x, y: r.y + r.h / 2, w: 4, hgt: 22, horiz: false },
    { h: 'e', x: r.x + r.w, y: r.y + r.h / 2, w: 4, hgt: 22, horiz: false },
  ];
  for (const b of bars) {
    if (b.horiz && r.w < 56) continue;
    if (!b.horiz && r.h < 56) continue;
    g.fillStyle = active === b.h ? '#ffb454' : 'rgba(255,255,255,0.95)';
    roundRectPath(g, b.x - b.w / 2, b.y - b.hgt / 2, b.w, b.hgt, 2.5);
    g.fill();
  }
  g.restore();

  // Etiqueta con el tamaño resultante.
  const dims = ui.orientedFull || getFullDims();
  const pxW = Math.max(1, Math.round(ui.draftCrop.w * dims.w));
  const pxH = Math.max(1, Math.round(ui.draftCrop.h * dims.h));
  const label = `${fmtInt(pxW)} × ${fmtInt(pxH)} px`;
  g.save();
  g.font = '650 11.5px Inter, system-ui, -apple-system, "Segoe UI", sans-serif';
  const textW = g.measureText(label).width;
  const chipW = textW + 34;
  const chipH = 27;
  const chipX = clamp(r.x, 8, Math.max(8, sw - chipW - 8));
  let chipY = r.y - chipH - 10;
  if (chipY < 8) chipY = Math.min(sh - chipH - 8, r.y + 10);
  roundRectPath(g, chipX, chipY, chipW, chipH, 8);
  g.fillStyle = 'rgba(13,16,22,0.93)';
  g.fill();
  g.strokeStyle = 'rgba(255,180,84,0.4)';
  g.lineWidth = 1;
  g.stroke();
  g.strokeStyle = '#ffb454';
  g.lineWidth = 1.5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(chipX + 11, chipY + 8);
  g.lineTo(chipX + 11, chipY + 17);
  g.lineTo(chipX + 20, chipY + 17);
  g.moveTo(chipX + 16, chipY + 10);
  g.lineTo(chipX + 16, chipY + 19);
  g.lineTo(chipX + 7, chipY + 19);
  g.stroke();
  g.fillStyle = '#f3f1ec';
  g.textBaseline = 'middle';
  g.fillText(label, chipX + 26, chipY + chipH / 2 + 0.5);
  g.restore();
}

function updateZoomUI() {
  const zoom = ui.hasImage && ui.preview ? getEffectiveZoom() : 1;
  els.zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  els.zoomOut.disabled = !!ui.preview && zoom <= MIN_ZOOM + 0.0001;
  els.zoomIn.disabled = !!ui.preview && zoom >= MAX_ZOOM - 0.0001;
}

function drawStage() {
  if (!stageCtx) return;
  const sw = stageSize.w;
  const sh = stageSize.h;
  const dpr = stageSize.dpr;
  if (!sw || !sh) return;
  stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  stageCtx.clearRect(0, 0, sw, sh);

  if (!ui.hasImage || !ui.preview) {
    updateZoomUI();
    return;
  }

  if (!ui.view.fit) {
    const z = clamp(ui.view.zoom, MIN_ZOOM, MAX_ZOOM);
    const pan = clampPanFor(z, ui.view.panX, ui.view.panY);
    ui.view.panX = pan.x;
    ui.view.panY = pan.y;
  }

  const rect = getImageRect();
  const g = stageCtx;

  // Sombra del lienzo.
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.6)';
  g.shadowBlur = 44;
  g.shadowOffsetY = 18;
  g.fillStyle = '#11141b';
  g.fillRect(rect.x, rect.y, rect.w, rect.h);
  g.restore();

  // Imagen sobre tablero de ajedrez (para transparencias).
  g.save();
  g.beginPath();
  g.rect(rect.x, rect.y, rect.w, rect.h);
  g.clip();
  g.fillStyle = getCheckerPattern();
  g.fillRect(rect.x, rect.y, rect.w, rect.h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(ui.preview, rect.x, rect.y, rect.w, rect.h);
  g.restore();

  // Borde fino.
  g.save();
  g.strokeStyle = 'rgba(255,255,255,0.16)';
  g.lineWidth = 1;
  g.strokeRect(rect.x + 0.5, rect.y + 0.5, Math.max(0, rect.w - 1), Math.max(0, rect.h - 1));
  g.restore();

  if (ui.cropMode && ui.cropOverlayReady) drawCropOverlay(rect);
  updateZoomUI();
}

function fitView() {
  ui.view.fit = true;
  ui.view.panX = 0;
  ui.view.panY = 0;
  drawStage();
}

function applyZoom(newZoom, px = stageSize.w / 2, py = stageSize.h / 2) {
  if (!ui.hasImage || !ui.preview) return;
  const oldZoom = getEffectiveZoom();
  const z = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
  const oldPanX = ui.view.fit ? 0 : ui.view.panX;
  const oldPanY = ui.view.fit ? 0 : ui.view.panY;
  const dx = px - stageSize.w / 2;
  const dy = py - stageSize.h / 2;
  const ratio = z / oldZoom;
  const rawX = oldPanX + (dx - oldPanX) * (1 - ratio);
  const rawY = oldPanY + (dy - oldPanY) * (1 - ratio);
  const pan = clampPanFor(z, rawX, rawY);
  ui.view.fit = false;
  ui.view.zoom = z;
  ui.view.panX = pan.x;
  ui.view.panY = pan.y;
  drawStage();
}

function zoomStep(dir) {
  if (!ui.hasImage || !ui.preview) return;
  const cur = getEffectiveZoom();
  let next;
  if (dir > 0) {
    next = ZOOM_STEPS.find((z) => z > cur * 1.012) ?? MAX_ZOOM;
  } else {
    const lower = ZOOM_STEPS.slice().reverse().find((z) => z < cur * 0.988);
    next = lower ?? MIN_ZOOM;
  }
  applyZoom(next);
}

function zoomTo100() {
  if (!ui.hasImage || !ui.preview) return;
  applyZoom(1, stageSize.w / 2, stageSize.h / 2);
}

function getStagePoint(event) {
  const r = els.stage.getBoundingClientRect();
  return { x: event.clientX - r.left, y: event.clientY - r.top };
}

function onCanvasPointerDown(event) {
  if (!ui.hasImage || !ui.preview || ui.loadingFile) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  const { x: px, y: py } = getStagePoint(event);

  if (ui.cropMode) {
    if (!ui.cropOverlayReady) return;
    const imgRect = getImageRect();
    if (!imgRect) return;
    const hit = cropHitTest(px, py, imgRect);
    const startN = {
      x: (px - imgRect.x) / imgRect.w,
      y: (py - imgRect.y) / imgRect.h,
    };
    const drag = {
      pointerId: event.pointerId,
      startN,
      orig: { ...ui.draftCrop },
      rect: imgRect,
      handle: hit,
      mode: 'resize',
    };
    if (hit === 'move') {
      drag.mode = 'move';
    } else if (hit && hit !== 'move') {
      drag.mode = 'resize';
      drag.handle = hit;
    } else {
      const anchor = { x: clamp01(startN.x), y: clamp01(startN.y) };
      drag.mode = 'new';
      drag.handle = 'se';
      drag.anchor = anchor;
      ui.draftCrop = { x: anchor.x, y: anchor.y, w: 0.0001, h: 0.0001 };
    }
    ui.cropDrag = drag;
    ui.cropHover = drag.handle;
    try { els.canvas.setPointerCapture(event.pointerId); } catch { /* nada */ }
    els.canvas.style.cursor = drag.mode === 'move' ? 'move' : cropCursorFor(drag.handle);
    event.preventDefault();
    drawStage();
    return;
  }

  // No convertir la vista en manual hasta que el puntero se mueva de verdad:
  // así un doble clic (que empieza con dos pointerdown) puede alternar entre
  // «Ajustar» y «100 %» sin que el primer clic rompa el estado de ajuste.
  const zoom = getEffectiveZoom();
  ui.pointerPan = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    panX: ui.view.fit ? 0 : ui.view.panX,
    panY: ui.view.fit ? 0 : ui.view.panY,
    zoom,
    moved: false,
  };
  try { els.canvas.setPointerCapture(event.pointerId); } catch { /* nada */ }
  event.preventDefault();
}

function onCanvasPointerMove(event) {
  if (!ui.hasImage) return;
  const { x: px, y: py } = getStagePoint(event);

  if (ui.cropDrag && ui.cropDrag.pointerId === event.pointerId) {
    const rect = ui.cropDrag.rect;
    const nx = (px - rect.x) / rect.w;
    const ny = (py - rect.y) / rect.h;
    ui.draftCrop = computeCropDrag(ui.cropDrag, nx, ny);
    ui.cropHover = ui.cropDrag.handle;
    event.preventDefault();
    drawStage();
    return;
  }

  if (ui.pointerPan && ui.pointerPan.pointerId === event.pointerId) {
    const dx = event.clientX - ui.pointerPan.startX;
    const dy = event.clientY - ui.pointerPan.startY;
    if (!ui.pointerPan.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      ui.pointerPan.moved = true;
      ui.view.fit = false;
      ui.view.zoom = ui.pointerPan.zoom;
      ui.view.panX = ui.pointerPan.panX;
      ui.view.panY = ui.pointerPan.panY;
      els.app.classList.add('is-panning');
    }
    const pan = clampPanFor(ui.view.zoom, ui.pointerPan.panX + dx, ui.pointerPan.panY + dy);
    ui.view.panX = pan.x;
    ui.view.panY = pan.y;
    event.preventDefault();
    drawStage();
    return;
  }

  if (ui.cropMode) {
    const imgRect = ui.preview && ui.cropOverlayReady ? getImageRect() : null;
    const hit = imgRect ? cropHitTest(px, py, imgRect) : null;
    if (hit !== ui.cropHover) {
      ui.cropHover = hit;
      drawStage();
    }
    els.canvas.style.cursor = imgRect ? cropCursorFor(hit) : 'default';
  }
}

function finishPointer(event) {
  if (ui.cropDrag && ui.cropDrag.pointerId === event.pointerId) {
    const drag = ui.cropDrag;
    ui.cropDrag = null;
    if (drag.mode === 'new' && (ui.draftCrop.w < 0.004 || ui.draftCrop.h < 0.004)) {
      ui.draftCrop = { ...drag.orig };
    }
    try { els.canvas.releasePointerCapture(event.pointerId); } catch { /* nada */ }
    const { x: px, y: py } = getStagePoint(event);
    const imgRect = getImageRect();
    const hit = imgRect ? cropHitTest(px, py, imgRect) : null;
    ui.cropHover = hit;
    els.canvas.style.cursor = imgRect ? cropCursorFor(hit) : 'default';
    drawStage();
    return;
  }
  if (ui.pointerPan && ui.pointerPan.pointerId === event.pointerId) {
    ui.pointerPan = null;
    els.app.classList.remove('is-panning');
    try { els.canvas.releasePointerCapture(event.pointerId); } catch { /* nada */ }
  }
}

function onCanvasWheel(event) {
  if (!ui.hasImage || !ui.preview || ui.loadingFile) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 320 : 1;
  const delta = event.deltaY * unit;
  if (!delta) return;
  const factor = Math.exp(-delta * 0.0016);
  const { x, y } = getStagePoint(event);
  applyZoom(getEffectiveZoom() * factor, x, y);
}

function onCanvasLeave() {
  if (ui.cropMode && !ui.cropDrag && ui.cropHover) {
    ui.cropHover = null;
    drawStage();
    if (ui.cropOverlayReady && ui.preview) els.canvas.style.cursor = 'crosshair';
  }
}

function resizeStage() {
  const rect = els.stage.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  stageSize = { w: rect.width, h: rect.height, dpr };
  const cw = Math.max(1, Math.round(rect.width * dpr));
  const ch = Math.max(1, Math.round(rect.height * dpr));
  if (els.canvas.width !== cw || els.canvas.height !== ch) {
    els.canvas.width = cw;
    els.canvas.height = ch;
  }
  drawStage();
}

/* ─────────────────────── Modal de redimensionado ───────────────────────── */

function validateResizeDraft() {
  const d = ui.resizeDraft;
  if (!d) return { ok: false, message: 'Sin datos.' };
  const w = Number(d.width);
  const h = Number(d.height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
    return { ok: false, message: 'Introduce números enteros mayores que cero.' };
  }
  if (w > MAX_SIDE || h > MAX_SIDE) {
    return { ok: false, message: `El lado mayor no puede superar ${fmtInt(MAX_SIDE)} px.` };
  }
  if (w * h > MAX_PIXELS) {
    return { ok: false, message: `La salida no puede superar ${fmtInt(MAX_PIXELS / 1_000_000)} megapíxeles (${fmtInt(MAX_PIXELS)} px).` };
  }
  return { ok: true };
}

function updateResizeModal() {
  const d = ui.resizeDraft;
  if (!d) return;
  const nat = d.nat;

  els.resizeLinkBtn.setAttribute('aria-pressed', d.linked ? 'true' : 'false');
  els.resizeLinkBtn.title = d.linked ? 'Proporciones bloqueadas' : 'Proporciones libres';
  els.resizeLinkBtn.setAttribute('aria-label', d.linked ? 'Desbloquear proporciones' : 'Bloquear proporciones');
  // Solo se reemplaza el icono cuando cambia de estado: si se reconstruye mientras
  // el botón recibe un clic, el navegador puede perder el evento.
  const linkState = d.linked ? 'true' : 'false';
  if (els.resizeLinkBtn.dataset.linked !== linkState) {
    els.resizeLinkBtn.dataset.linked = linkState;
    els.resizeLinkBtn.innerHTML = svgIcon(d.linked ? 'link' : 'unlink');
  }

  const check = validateResizeDraft();
  if (check.ok) {
    const w = d.width;
    const h = d.height;
    els.resizeSummary.innerHTML = `<span>Salida <strong>${fmtInt(w)} × ${fmtInt(h)} px</strong> · ${fmtMP(w * h)}</span>`;
    const pw = Math.round((w / nat.w) * 100);
    const ph = Math.round((h / nat.h) * 100);
    els.resizeScale.textContent = (d.linked || pw === ph) ? `${pw} % del original` : `${pw} % × ${ph} %`;
    els.resizeError.hidden = true;
    els.resizeErrorText.textContent = '';
  } else {
    const validDims = Number.isFinite(d.width) && Number.isFinite(d.height) && d.width > 0 && d.height > 0;
    if (validDims) {
      els.resizeSummary.innerHTML = `<span>Salida <strong>${fmtInt(d.width)} × ${fmtInt(d.height)} px</strong> · ${fmtMP(d.width * d.height)}</span>`;
      const pw = Math.round((d.width / nat.w) * 100);
      const ph = Math.round((d.height / nat.h) * 100);
      els.resizeScale.textContent = pw === ph ? `${pw} % del original` : `${pw} % × ${ph} %`;
    } else {
      els.resizeSummary.textContent = 'Introduce las dimensiones de salida.';
      els.resizeScale.textContent = '—';
    }
    els.resizeError.hidden = false;
    els.resizeErrorText.textContent = check.message;
  }
  els.resizeApplyBtn.disabled = !check.ok;
}

function openResizeModal() {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  closeDrawers();
  const nat = getNaturalDims();
  ui.resizeDraft = {
    width: state.resize.width,
    height: state.resize.height,
    linked: state.resize.linked !== false,
    nat,
  };
  ui.resizeReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : els.resizeBtn;
  els.resizeWidth.value = String(ui.resizeDraft.width);
  els.resizeHeight.value = String(ui.resizeDraft.height);
  els.resizeModal.hidden = false;
  updateResizeModal();
  requestAnimationFrame(() => {
    els.resizeWidth.focus();
    els.resizeWidth.select();
  });
}

function closeResizeModal() {
  if (els.resizeModal.hidden) return;
  els.resizeModal.hidden = true;
  ui.resizeDraft = null;
  const back = ui.resizeReturnFocus;
  ui.resizeReturnFocus = null;
  if (back && typeof back.focus === 'function' && document.contains(back) && !back.disabled) {
    back.focus({ preventScroll: true });
  }
}

function handleResizeInput(which, event) {
  const d = ui.resizeDraft;
  if (!d) return;
  const raw = event.target.value.trim();
  const num = raw === '' ? NaN : Math.round(Number(raw));
  d[which] = Number.isFinite(num) ? num : NaN;
  if (d.linked && Number.isFinite(num) && num > 0) {
    if (which === 'width') {
      d.height = Math.max(1, Math.round((num * d.nat.h) / d.nat.w));
      els.resizeHeight.value = String(d.height);
    } else {
      d.width = Math.max(1, Math.round((num * d.nat.w) / d.nat.h));
      els.resizeWidth.value = String(d.width);
    }
  }
  updateResizeModal();
}

function handleResizeBlur(which) {
  const d = ui.resizeDraft;
  if (!d) return;
  if (which === 'width' && !Number.isFinite(d.width)) d.width = state.resize.width;
  if (which === 'height' && !Number.isFinite(d.height)) d.height = state.resize.height;
  els.resizeWidth.value = String(Number.isFinite(d.width) ? d.width : state.resize.width);
  els.resizeHeight.value = String(Number.isFinite(d.height) ? d.height : state.resize.height);
  updateResizeModal();
}

function toggleResizeLink() {
  const d = ui.resizeDraft;
  if (!d) return;
  d.linked = !d.linked;
  if (d.linked && Number.isFinite(d.width) && d.width > 0) {
    d.height = Math.max(1, Math.round((d.width * d.nat.h) / d.nat.w));
    els.resizeHeight.value = String(d.height);
  }
  updateResizeModal();
}

function applyResizePreset(scale) {
  const d = ui.resizeDraft;
  if (!d || !Number.isFinite(scale)) return;
  d.width = Math.max(1, Math.round((d.nat.w * scale) / 100));
  d.height = Math.max(1, Math.round((d.nat.h * scale) / 100));
  d.linked = true;
  els.resizeWidth.value = String(d.width);
  els.resizeHeight.value = String(d.height);
  updateResizeModal();
}

function applyResizeNatural() {
  const d = ui.resizeDraft;
  if (!d) return;
  d.width = Math.max(1, Math.round(d.nat.w));
  d.height = Math.max(1, Math.round(d.nat.h));
  d.linked = true;
  els.resizeWidth.value = String(d.width);
  els.resizeHeight.value = String(d.height);
  updateResizeModal();
}

function applyResizeModal() {
  const d = ui.resizeDraft;
  if (!d) return;
  const check = validateResizeDraft();
  if (!check.ok) return;
  const { width, height, linked } = d;
  const changed = width !== state.resize.width || height !== state.resize.height || linked !== state.resize.linked;
  closeResizeModal();
  if (!changed) return;
  state.resize = { width, height, linked };
  pushHistory('Redimensionar', 'resize', `${fmtInt(width)} × ${fmtInt(height)} px`);
  refreshAfterStateChange(0);
}

/* ───────────────────────────── Exportación ─────────────────────────────── */

function currentExportQuality() {
  const fmt = ui.exportSettings.format;
  return fmt === 'png' ? 0.9 : ui.exportSettings[fmt] / 100;
}

function exportStatePayload() {
  return {
    crop: { ...state.crop },
    orientation: state.orientation.slice(),
    resize: { ...state.resize },
    layers: state.layers.map((layer) => ({ type: layer.type, value: layer.value, enabled: layer.enabled })),
  };
}

function exportKey() {
  const fmt = ui.exportSettings.format;
  const q = fmt === 'png' ? 1 : ui.exportSettings[fmt] / 100;
  return JSON.stringify({
    s: {
      c: [state.crop.x, state.crop.y, state.crop.w, state.crop.h],
      o: state.orientation,
      r: [state.resize.width, state.resize.height],
      l: state.layers.map((layer) => [layer.type, layer.value, layer.enabled ? 1 : 0]),
    },
    f: fmt,
    q,
  });
}

function ensureSupportedFormat() {
  if (ui.formats[ui.exportSettings.format]) return;
  ui.exportSettings.format = ['png', 'jpeg', 'webp'].find((f) => ui.formats[f]) || 'png';
}

function mimeLabel(type) {
  if (type === 'image/png') return 'PNG';
  if (type === 'image/jpeg') return 'JPEG';
  if (type === 'image/webp') return 'WebP';
  return type || 'Archivo';
}

function renderExportButton() {
  const fmt = ui.exportSettings.format;
  const busy = ui.exporting;
  const check = validateExportDimensions();
  const estError = ui.estimate.status === 'error' && ui.estimate.key === exportKey();
  els.exportBtn.disabled = !ui.hasImage || busy || ui.loadingFile || !ui.formats[fmt] || estError || !check.ok;
  if (busy) {
    els.exportBtn.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>Generando archivo…</span>`;
  } else {
    els.exportBtn.innerHTML = `${svgIcon('download')}<span>Exportar ${FORMAT_LABEL[fmt]}</span>`;
  }
}

function validateExportDimensions() {
  if (!ui.hasImage) return { ok: false, message: 'No hay imagen.' };
  const w = state.resize.width;
  const h = state.resize.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return { ok: false, message: 'Dimensiones no válidas.' };
  if (w > MAX_SIDE || h > MAX_SIDE) return { ok: false, message: `El lado mayor no puede superar ${fmtInt(MAX_SIDE)} px.` };
  if (w * h > MAX_PIXELS) return { ok: false, message: `La salida no puede superar ${fmtInt(MAX_PIXELS / 1_000_000)} megapíxeles.` };
  return { ok: true };
}

function renderExportControls() {
  const fmt = ui.exportSettings.format;
  $$('.format-card', els.formatGrid).forEach((btn) => {
    const f = btn.dataset.format;
    const supported = !!ui.formats[f];
    const active = f === fmt && supported;
    btn.disabled = !supported;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = (f === fmt || (!ui.formats[fmt] && supported && f === 'png')) ? 0 : -1;
    if (!supported) btn.title = `${FORMAT_LABEL[f]} no está disponible en este navegador`;
  });

  const isPng = fmt === 'png';
  els.qualityBlock.hidden = isPng;
  els.pngNote.hidden = !isPng;
  if (!isPng) {
    const q = ui.exportSettings[fmt];
    els.exportQuality.value = String(q);
    els.exportQuality.style.setProperty('--pct', `${(((q - 10) / 90) * 100).toFixed(1)}%`);
    els.qualityValue.textContent = `${q} %`;
    els.qualityNote.textContent = fmt === 'jpeg'
      ? 'Más calidad, más peso. Si la imagen tiene transparencia, se rellena con blanco.'
      : 'Buen equilibrio a partir del 80 %. Conserva la transparencia y suele pesar menos que JPEG.';
  }
  renderExportButton();
}

function renderWeight() {
  const fmt = ui.exportSettings.format;
  const label = FORMAT_LABEL[fmt];
  const est = ui.estimate;

  if (!ui.hasImage) {
    els.weightValue.textContent = '—';
    els.weightStatus.dataset.state = 'idle';
    els.weightStatus.textContent = '—';
    els.weightMeta.textContent = 'Abre una imagen para exportar';
    return;
  }

  const w = state.resize.width;
  const h = state.resize.height;
  const key = exportKey();

  if (est.status === 'pending' || est.status === 'idle' || est.key !== key) {
    els.weightValue.innerHTML = '<span class="weight-skeleton" role="status" aria-label="Calculando peso"></span>';
    els.weightStatus.dataset.state = 'pending';
    els.weightStatus.innerHTML = '<span class="spinner" aria-hidden="true"></span> Calculando…';
    els.weightMeta.textContent = `${label} · ${fmtInt(w)} × ${fmtInt(h)} px · ${fmtMP(w * h)}`;
    return;
  }

  if (est.status === 'ready') {
    els.weightValue.textContent = formatBytes(est.size);
    els.weightValue.title = `${fmtInt(est.size)} bytes`;
    els.weightStatus.dataset.state = 'ready';
    els.weightStatus.textContent = 'Listo';
    els.weightMeta.textContent = `${mimeLabel(est.type)} · ${fmtInt(est.width)} × ${fmtInt(est.height)} px · ${fmtInt(est.size)} bytes`;
    return;
  }

  els.weightValue.textContent = '—';
  els.weightValue.title = '';
  els.weightStatus.dataset.state = 'error';
  els.weightStatus.textContent = 'No disponible';
  els.weightMeta.textContent = est.error || 'No se pudo calcular el peso de la exportación.';
}

function invalidateEstimate(immediate = false) {
  if (!ui.hasImage || ui.tab !== 'export') return;
  const key = exportKey();
  if ((ui.estimate.status === 'ready' || ui.estimate.status === 'pending') && ui.estimate.key === key) {
    renderWeight();
    renderExportButton();
    return;
  }
  ui.estimate = { key, status: 'pending', size: null, type: null, width: 0, height: 0, error: null };
  renderWeight();
  renderExportControls();
  clearTimeout(ui.estimateTimer);
  const epoch = ui.imageEpoch;
  ui.estimateTimer = setTimeout(() => {
    ui.estimateTimer = null;
    runEstimate(key, epoch);
  }, immediate ? 10 : 260);
}

async function runEstimate(key, epoch) {
  if (!ui.hasImage || epoch !== ui.imageEpoch || ui.tab !== 'export') return;
  if (key !== exportKey()) {
    invalidateEstimate(false);
    return;
  }
  const seq = ++ui.estimateSeq;
  const fmt = ui.exportSettings.format;
  const quality = currentExportQuality();
  try {
    const res = await bridge.request('export', {
      epoch,
      key,
      mode: 'estimate',
      state: exportStatePayload(),
      format: fmt,
      quality,
    });
    if (seq !== ui.estimateSeq || epoch !== ui.imageEpoch || ui.tab !== 'export' || key !== exportKey()) return;
    if (res.engine) updateEngine(res.engine);
    ui.estimate = {
      key, status: 'ready', size: res.size, type: res.type, width: res.width, height: res.height, error: null,
    };
  } catch (err) {
    if (seq !== ui.estimateSeq || epoch !== ui.imageEpoch || ui.tab !== 'export' || key !== exportKey()) return;
    console.error(err);
    ui.estimate = {
      key, status: 'error', size: null, type: null, width: 0, height: 0,
      error: err && err.message ? err.message : 'No se pudo calcular el peso de la exportación.',
    };
  }
  renderWeight();
  renderExportControls();
}

function selectFormat(format) {
  if (!FORMAT_LABEL[format] || ui.exporting) return;
  if (!ui.formats[format]) {
    toast(`${FORMAT_LABEL[format]} no está disponible en este navegador.`, 'info');
    return;
  }
  if (ui.exportSettings.format === format) return;
  ui.exportSettings.format = format;
  renderExportControls();
  invalidateEstimate(false);
}

function baseExportName() {
  const raw = (ui.source && ui.source.name) || 'imagen';
  const base = raw.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '-').trim();
  return base || 'imagen';
}

async function handleExportClick() {
  if (!ui.hasImage || ui.exporting || ui.loadingFile) return;
  const fmt = ui.exportSettings.format;
  if (!ui.formats[fmt]) {
    toast(`${FORMAT_LABEL[fmt]} no está disponible en este navegador.`, 'info');
    return;
  }
  const dimsCheck = validateExportDimensions();
  if (!dimsCheck.ok) {
    toast(dimsCheck.message, 'error');
    return;
  }

  const epoch = ui.imageEpoch;
  const key = exportKey();
  const quality = currentExportQuality();
  clearTimeout(ui.estimateTimer);
  ui.estimateTimer = null;
  ui.estimateSeq += 1;
  ui.exporting = true;
  ui.estimate = { key, status: 'pending', size: null, type: null, width: 0, height: 0, error: null };
  renderExportControls();
  renderWeight();

  try {
    const res = await bridge.request('export', {
      epoch,
      key,
      mode: 'download',
      state: exportStatePayload(),
      format: fmt,
      quality,
    });
    if (epoch !== ui.imageEpoch) return;
    if (res.engine) updateEngine(res.engine);

    const blob = new Blob([res.buffer], { type: res.type || FORMAT_MIME[fmt] });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseExportName()}-editada.${EXT_BY_TYPE[res.type] || (fmt === 'jpeg' ? 'jpg' : fmt)}`;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);

    if (key === exportKey()) {
      ui.estimate = {
        key, status: 'ready', size: res.size, type: res.type, width: res.width, height: res.height, error: null,
      };
    }
    if (res.type && FORMAT_MIME[fmt] && res.type !== FORMAT_MIME[fmt]) {
      toast(`Tu navegador no pudo generar ${FORMAT_LABEL[fmt]}; se descargó como ${mimeLabel(res.type)}.`, 'info', 5200);
    } else {
      toast(`Imagen exportada · ${FORMAT_LABEL[fmt]} · ${formatBytes(res.size)}`, 'success', 4300);
    }
  } catch (err) {
    if (epoch === ui.imageEpoch) {
      console.error(err);
      toast(err && err.message ? err.message : 'No se pudo exportar la imagen.', 'error', 5200);
      if (key === exportKey()) {
        ui.estimate = {
          key, status: 'error', size: null, type: null, width: 0, height: 0,
          error: err && err.message ? err.message : 'No se pudo exportar la imagen.',
        };
      }
    }
  } finally {
    if (epoch === ui.imageEpoch) {
      ui.exporting = false;
      renderExportControls();
      renderWeight();
    } else {
      ui.exporting = false;
    }
  }
}

function setTab(tab) {
  if (tab !== 'adjust' && tab !== 'export') return;
  ui.tab = tab;
  const isAdjust = tab === 'adjust';
  els.tabAdjust.classList.toggle('is-active', isAdjust);
  els.tabExport.classList.toggle('is-active', !isAdjust);
  els.tabAdjust.setAttribute('aria-selected', isAdjust ? 'true' : 'false');
  els.tabExport.setAttribute('aria-selected', isAdjust ? 'false' : 'true');
  els.tabAdjust.tabIndex = isAdjust ? 0 : -1;
  els.tabExport.tabIndex = isAdjust ? -1 : 0;
  els.panelAdjust.hidden = !isAdjust;
  els.panelExport.hidden = isAdjust;
  if (!isAdjust) {
    renderExportControls();
    renderWeight();
    invalidateEstimate(false);
  } else {
    clearTimeout(ui.estimateTimer);
    ui.estimateTimer = null;
  }
}

/* ───────────────────────── Paneles móviles (drawer) ────────────────────── */

function syncDrawerAria() {
  els.mobileLayersBtn.setAttribute('aria-expanded', ui.drawer === 'left' ? 'true' : 'false');
  els.mobilePanelsBtn.setAttribute('aria-expanded', ui.drawer === 'right' ? 'true' : 'false');
}

function closeDrawers() {
  if (!ui.drawer) return;
  ui.drawer = null;
  els.app.classList.remove('drawer-left-open', 'drawer-right-open');
  els.sidebarScrim.hidden = true;
  syncDrawerAria();
  syncInert();
}

function toggleDrawer(side) {
  if (!ui.hasImage || ui.cropMode || ui.loadingFile) return;
  if (ui.drawer === side) {
    closeDrawers();
    return;
  }
  ui.drawer = null;
  els.app.classList.remove('drawer-left-open', 'drawer-right-open');
  ui.drawer = side;
  els.app.classList.add(side === 'left' ? 'drawer-left-open' : 'drawer-right-open');
  els.sidebarScrim.hidden = false;
  syncDrawerAria();
  syncInert();
}

/* ─────────────────────── Atajos y eventos globales ─────────────────────── */

function isFormField(target) {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Solo los campos con edición de texto conservan su propio Ctrl+Z nativo. */
function isTextEntryTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  if (target.tagName !== 'INPUT') return false;
  const type = (target.getAttribute('type') || 'text').toLowerCase();
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes(type);
}

function onGlobalKeydown(event) {
  if (!els.resizeModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeResizeModal();
    }
    return;
  }
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();

  if (ui.cropMode) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelCrop();
      return;
    }
    if (event.key === 'Enter' && !(event.target instanceof Element && event.target.closest('button, select, input, textarea, a'))) {
      event.preventDefault();
      applyCrop();
    }
    return;
  }

  // Los deslizadores y botones no son campos de texto: Ctrl+Z debe deshacer
  // aunque el foco siga en el control que se acaba de ajustar.
  if (mod && key === 'z' && !isTextEntryTarget(event.target)) {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && key === 'y' && !isTextEntryTarget(event.target)) {
    event.preventDefault();
    redo();
    return;
  }
  if (mod && key === 'o') {
    event.preventDefault();
    if (!els.openBtn.disabled) els.fileInput.click();
    return;
  }
  if (event.key === 'Escape') {
    if (ui.drawer) {
      closeDrawers();
      return;
    }
  }
  if (!ui.hasImage || ui.loadingFile || isFormField(event.target) || mod) return;
  if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    zoomStep(1);
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault();
    zoomStep(-1);
  } else if (event.key === '0') {
    event.preventDefault();
    fitView();
  }
}

function hasFileDrag(event) {
  const dt = event.dataTransfer;
  if (!dt) return false;
  if (dt.types && Array.from(dt.types).includes('Files')) return true;
  return dragDepth > 0;
}

function bindEvents() {
  // Marca / abrir archivo
  els.brandBtn.addEventListener('click', () => {
    if (ui.hasImage) fitView();
  });
  const openPicker = () => {
    if (ui.cropMode || ui.loadingFile) return;
    els.fileInput.click();
  };
  els.openBtn.addEventListener('click', openPicker);
  els.heroOpenBtn.addEventListener('click', openPicker);
  els.heroSampleBtn.addEventListener('click', loadSample);
  els.fileInput.addEventListener('change', () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = '';
    if (file) loadFile(file);
  });

  // Historial
  els.undoBtn.addEventListener('click', undo);
  els.redoBtn.addEventListener('click', redo);
  els.historyList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-history-index]');
    if (!btn) return;
    goToHistory(Number(btn.dataset.historyIndex));
  });

  // Herramientas de geometría
  els.cropBtn.addEventListener('click', enterCropMode);
  els.rotateLeftBtn.addEventListener('click', () => applyOrientation('rotateCcw'));
  els.rotateRightBtn.addEventListener('click', () => applyOrientation('rotateCw'));
  els.flipHBtn.addEventListener('click', () => applyOrientation('flipH'));
  els.flipVBtn.addEventListener('click', () => applyOrientation('flipV'));
  els.resizeBtn.addEventListener('click', openResizeModal);

  // Barra de recorte
  els.cropAspect.addEventListener('change', handleAspectChange);
  els.cropRotateLeftBtn.addEventListener('click', () => applyOrientationInCrop('rotateCcw'));
  els.cropRotateRightBtn.addEventListener('click', () => applyOrientationInCrop('rotateCw'));
  els.cropFlipHBtn.addEventListener('click', () => applyOrientationInCrop('flipH'));
  els.cropFlipVBtn.addEventListener('click', () => applyOrientationInCrop('flipV'));
  els.cropResetBtn.addEventListener('click', resetCropDraft);
  els.cropCancelBtn.addEventListener('click', cancelCrop);
  els.cropApplyBtn.addEventListener('click', applyCrop);

  // Zoom
  els.zoomOut.addEventListener('click', () => zoomStep(-1));
  els.zoomIn.addEventListener('click', () => zoomStep(1));
  els.zoomLabel.addEventListener('click', zoomTo100);
  els.zoomFit.addEventListener('click', fitView);

  // Pestañas
  els.tabAdjust.addEventListener('click', () => setTab('adjust'));
  els.tabExport.addEventListener('click', () => setTab('export'));
  [els.tabAdjust, els.tabExport].forEach((tab) => {
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = ui.tab === 'adjust' ? 'export' : 'adjust';
      setTab(next);
      (next === 'adjust' ? els.tabAdjust : els.tabExport).focus();
    });
  });

  // Capas: añadir / vaciar / interacción
  els.addGrid.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-add]');
    if (btn) addLayer(btn.dataset.add);
  });
  els.clearLayersBtn.addEventListener('click', clearLayers);
  els.layersList.addEventListener('click', (event) => {
    const card = event.target.closest('.layer-card');
    if (!card) return;
    const id = card.dataset.layerId;
    const actionEl = event.target.closest('[data-action]');
    const action = actionEl ? actionEl.dataset.action : null;
    if (action === 'toggle-layer') {
      toggleLayer(id);
    } else if (action === 'delete-layer') {
      deleteLayer(id);
    } else if (action === 'move-up') {
      moveLayer(id, -1);
    } else if (action === 'move-down') {
      moveLayer(id, 1);
    } else {
      selectLayer(id);
    }
  });

  els.layerEditor.addEventListener('input', handleLayerEditorInput);
  els.layerEditor.addEventListener('change', handleLayerEditorChange);
  els.layerEditor.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="reset-layer"]')) resetSelectedLayer();
  });

  // Exportación
  els.formatGrid.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-format]');
    if (btn) selectFormat(btn.dataset.format);
  });
  els.formatGrid.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const enabled = ['png', 'jpeg', 'webp'].filter((f) => ui.formats[f]);
    if (enabled.length < 2) return;
    event.preventDefault();
    const dir = (event.key === 'ArrowRight' || event.key === 'ArrowDown') ? 1 : -1;
    let idx = enabled.indexOf(ui.exportSettings.format);
    if (idx < 0) idx = 0;
    idx = (idx + dir + enabled.length) % enabled.length;
    const next = enabled[idx];
    selectFormat(next);
    const btn = $(`[data-format="${next}"]`, els.formatGrid);
    if (btn) btn.focus();
  });
  els.exportQuality.addEventListener('input', () => {
    const fmt = ui.exportSettings.format;
    if (fmt === 'png') return;
    const q = clamp(Math.round(Number(els.exportQuality.value) || 90), 10, 100);
    ui.exportSettings[fmt] = q;
    els.qualityValue.textContent = `${q} %`;
    els.exportQuality.style.setProperty('--pct', `${(((q - 10) / 90) * 100).toFixed(1)}%`);
    invalidateEstimate(false);
  });
  els.exportBtn.addEventListener('click', handleExportClick);

  // Modal de tamaño
  els.resizeCloseBtn.addEventListener('click', closeResizeModal);
  els.resizeCancelBtn.addEventListener('click', closeResizeModal);
  els.resizeApplyBtn.addEventListener('click', applyResizeModal);
  els.resizeLinkBtn.addEventListener('click', toggleResizeLink);
  els.resizeNaturalBtn.addEventListener('click', applyResizeNatural);
  els.resizePresets.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-scale]');
    if (btn) applyResizePreset(Number(btn.dataset.scale));
  });
  els.resizeWidth.addEventListener('input', (event) => handleResizeInput('width', event));
  els.resizeHeight.addEventListener('input', (event) => handleResizeInput('height', event));
  els.resizeWidth.addEventListener('blur', () => handleResizeBlur('width'));
  els.resizeHeight.addEventListener('blur', () => handleResizeBlur('height'));
  els.resizeModal.addEventListener('mousedown', (event) => {
    if (event.target === els.resizeModal) closeResizeModal();
  });
  els.resizeModal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeResizeModal();
      return;
    }
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      applyResizeModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = $$('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])', els.resizeModal)
      .filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // Lienzo
  els.canvas.addEventListener('pointerdown', onCanvasPointerDown);
  els.canvas.addEventListener('pointermove', onCanvasPointerMove);
  els.canvas.addEventListener('pointerup', finishPointer);
  els.canvas.addEventListener('pointercancel', finishPointer);
  els.canvas.addEventListener('pointerleave', onCanvasLeave);
  els.canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
  els.canvas.addEventListener('dblclick', () => {
    if (!ui.hasImage || !ui.preview || ui.cropMode || ui.loadingFile) return;
    if (ui.view.fit) zoomTo100();
    else fitView();
  });
  window.addEventListener('blur', () => {
    if (ui.cropDrag || ui.pointerPan) {
      ui.cropDrag = null;
      ui.pointerPan = null;
      els.app.classList.remove('is-panning');
      drawStage();
    }
  });

  // Paneles móviles
  els.mobileLayersBtn.addEventListener('click', () => toggleDrawer('left'));
  els.mobilePanelsBtn.addEventListener('click', () => toggleDrawer('right'));
  els.sidebarScrim.addEventListener('click', closeDrawers);
  const drawerQuery = window.matchMedia('(max-width: 1240px)');
  const onDrawerQueryChange = (event) => {
    if (!event.matches) closeDrawers();
    syncInert();
  };
  if (drawerQuery.addEventListener) drawerQuery.addEventListener('change', onDrawerQueryChange);
  else if (drawerQuery.addListener) drawerQuery.addListener(onDrawerQueryChange);

  // Arrastrar y soltar
  window.addEventListener('dragenter', (event) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    dragDepth += 1;
    els.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFileDrag(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', (event) => {
    if (!event.dataTransfer) return;
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    const files = event.dataTransfer.files;
    if (files && files.length) loadFile(files[0]);
  });

  // Pegar desde el portapapeles
  window.addEventListener('paste', (event) => {
    if (!els.resizeModal.hidden) return;
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          loadFile(file);
        }
        break;
      }
    }
  });

  window.addEventListener('keydown', onGlobalKeydown);
  window.addEventListener('resize', resizeStage);

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => resizeStage());
    ro.observe(els.stage);
  }
}

/* ─────────────────────────────── Arranque ──────────────────────────────── */

async function init() {
  cacheEls();
  hydrateIcons();
  stageCtx = els.canvas.getContext('2d');
  bindEvents();
  resizeStage();
  refreshTopbar();
  syncDrawerAria();
  syncInert();

  try {
    bridge = new WorkerBridge();
    const res = await bridge.request('init', {});
    ui.caps = res.caps;
    ui.formats = {
      png: !!(res.caps && res.caps.formats && res.caps.formats.png),
      jpeg: !!(res.caps && res.caps.formats && res.caps.formats.jpeg),
      webp: !!(res.caps && res.caps.formats && res.caps.formats.webp),
    };
    ensureSupportedFormat();
    updateEngine(res.engine);
    renderExportControls();
    renderWeight();
  } catch (err) {
    console.error(err);
    setEngineError(err && err.message ? err.message : 'No se pudo iniciar el procesador de imagen.');
    toast('No se pudo iniciar el procesador de imagen en segundo plano. Recarga la página o usa un navegador actualizado.', 'error', 7000);
  }
}

init();
