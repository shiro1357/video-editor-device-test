// 図形（VS-94）の形・色を選ぶ部品と、図形の素材を作る口。左の「グラフィック」と、右の「図形」の両方で使う。
// 色は選び終えた（change）ときに 1 回だけ知らせる。表示は textContent だけ。
import { createSlider } from './slider.js';
import { DEFAULT_SHAPE, SHAPES, STROKE_MAX, normalizeShape, shapeFile, shapeNames } from './shape-draw.js';

/** @typedef {import('./shape-draw.js').ShapeSpec} ShapeSpec */
/** @param {string} tag @param {Record<string, string>} [attrs] @param {(Node|string)[]} children @returns {any} */
export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}
/** モックの線の絵（24×24）。 @param {string} d */
export function lineIcon(d) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** 図形の素材を用意する（同じ形と色なら使い回す）。できなければ null。 @param {ShapeSpec} spec @returns {Promise<any>} */
export const shapeAsset = spec => /** @type {any} */ (window).__editorV5.addNamedStill(shapeNames(spec), () => shapeFile(spec));

/**
 * 形・塗り・線の欄。
 * @param {{id: string, withShape: boolean, onChange: (spec: ShapeSpec) => void}} o
 */
export function createShapeControls(o) {
  /** @type {ShapeSpec|null} */ let now = null;
  let lastFill = '#ff5a5f';
  const change = (/** @type {Partial<ShapeSpec>} */ part) => { if (now) { const next = normalizeShape({ ...now, ...part }); set(next); o.onChange(next); } };
  const shape = el('select', { id: o.id + 'Shape', 'aria-label': '図形の形' }, ...Object.entries(SHAPES).map(([k, s]) => el('option', { value: k }, s.name)));
  const useFill = el('input', { type: 'checkbox', id: o.id + 'UseFill' }), fill = el('input', { type: 'color', id: o.id + 'Fill', 'aria-label': '塗りの色' });
  const stroke = el('input', { type: 'color', id: o.id + 'Stroke', 'aria-label': '線の色' });
  const width = createSlider(document, { id: o.id + 'Width', label: '線の太さ', min: 0, max: STROKE_MAX, def: DEFAULT_SHAPE.strokeWidth, onCommit: v => change({ strokeWidth: v }) });
  shape.addEventListener('change', () => change({ shape: shape.value }));
  useFill.addEventListener('change', () => change({ fill: useFill.checked ? lastFill : 'none' }));
  fill.addEventListener('change', () => change({ fill: fill.value }));
  stroke.addEventListener('change', () => change({ stroke: stroke.value }));
  const box = el('div', { class: 'gr-controls' }, ...(o.withShape ? [el('label', { class: 'gr-row' }, el('span', {}, '形'), shape)] : []),
    el('div', { class: 'gr-row' }, el('label', { class: 'gr-check' }, useFill, '塗り'), fill), el('label', { class: 'gr-row' }, el('span', {}, '線の色'), stroke), width.el);
  let shown = '';
  /** @param {ShapeSpec} spec @param {boolean} [disabled] */
  function set(spec, disabled = false) {
    const key = JSON.stringify([spec, disabled]);
    if (key === shown) return;
    shown = key; now = spec;
    if (spec.fill !== 'none') lastFill = spec.fill;
    shape.value = spec.shape; useFill.checked = spec.fill !== 'none'; fill.value = lastFill; stroke.value = spec.stroke;
    for (const i of [shape, useFill, stroke]) i.disabled = disabled;
    fill.disabled = disabled || spec.fill === 'none';
    width.set(spec.strokeWidth, { disabled });
  }
  return { el: box, set, /** 選んでいる物が替わったとき: 入れていない値を捨てる */ reset() { width.drop(); shown = ''; } };
}
