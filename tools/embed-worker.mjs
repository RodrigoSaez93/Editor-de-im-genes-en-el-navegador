#!/usr/bin/env node
/**
 * Sincroniza la copia incrustada de js/worker.js dentro de index.html.
 * Esa copia solo se usa como respaldo cuando la página se abre con file://
 * (los navegadores bloquean los workers externos en ese protocolo).
 *
 * Uso: node tools/embed-worker.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workerPath = path.join(root, 'js', 'worker.js');
const htmlPath = path.join(root, 'index.html');

const worker = fs.readFileSync(workerPath, 'utf8');
if (/<\/script/i.test(worker)) {
  throw new Error('js/worker.js contiene "</script": no se puede incrustar tal cual en HTML.');
}

const html = fs.readFileSync(htmlPath, 'utf8');
const block = /(<script type="text\/plain" id="lumen-worker-src">)[\s\S]*?(<\/script>)/;
if (!block.test(html)) {
  throw new Error('No se encontró el bloque lumen-worker-src en index.html.');
}

const next = html.replace(block, (_match, open, close) => `${open}\n${worker.trimEnd()}\n${close}`);
fs.writeFileSync(htmlPath, next);
console.log(`Worker incrustado en index.html (${worker.length} caracteres).`);
