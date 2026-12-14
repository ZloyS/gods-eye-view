import { normalizeDisplayText } from '../data/displayText.js';
import { formatNumber, t, tn } from '../i18n/index.js';

/**
 * What a chat question is asked about: an area and lists of map items any
 * part of the app attaches to GEV Chat (`chat-attach`, see chatControl.js).
 * Unlike a draft attachment, the context stays with the conversation: each
 * question carries it as data until its chip is removed.
 *
 * `chat-attach` takes `{area, items, label, icon, source}`, each optional:
 * - `area`: `{id, title, geometry}`, a GeoJSON Polygon or MultiPolygon (as
 *   an area page's section gets it); its chip shows the title.
 * - `items`: `[{key, name, layerId, id, kind, lat, lon, fields}]`, up to
 *   MAX_CONTEXT_ITEMS, `fields` a flat object of short values (altitude,
 *   speed); their chip shows `label` ("10 flights under 3 km").
 * - `icon`: the items chip's Material Symbols icon; `flight` for aircraft.
 * - `source`: `{name, url, detail, time}` or a list of them, the data the
 *   items come from and when (epoch ms), for the answer's Sources line.
 */

/** The most items one list carries to the model. */
export const MAX_CONTEXT_ITEMS = 50;
/** The most chips the context holds; the oldest goes first. */
export const MAX_CONTEXT_CHIPS = 4;
const MAX_FIELDS = 12;
const MAX_POSITIONS = 200;
const AIRCRAFT_LAYERS = new Set(['flights', 'military']);

/** Feed text as the model reads it (as chatAttachments.js does). */
export const contextText = (value, maxLength) =>
  normalizeDisplayText(
    String(value ?? '').replace(/[؜᠎​-‏‪-‮⁠-⁩﻿]/g, ''),
    maxLength,
  );

const finite = (value) => (Number.isFinite(value) ? value : undefined);
const round = (value, digits) => Number(value.toFixed(digits));

/** A ring kept short for the model: rounded, every nth position. */
function shortRing(ring) {
  const points = ring.filter(
    (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
  );
  const step = Math.max(1, Math.ceil(points.length / MAX_POSITIONS));
  const kept = points.filter((_, index) => index % step === 0);
  const last = points.at(-1);
  if (last && kept.at(-1) !== last) kept.push(last);
  return kept.map(([lon, lat]) => [round(lon, 5), round(lat, 5)]);
}

/** A polygon's outline as sent: rings shortened; null for anything else. */
function outlineOf(geometry) {
  if (geometry?.type === 'Polygon' && Array.isArray(geometry.coordinates))
    return {
      type: 'Polygon',
      coordinates: [shortRing(geometry.coordinates[0] ?? [])],
    };
  if (geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates))
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon) => [
        shortRing(polygon?.[0] ?? []),
      ]),
    };
  return null;
}

function fieldsOf(fields) {
  if (!fields || typeof fields !== 'object') return {};
  const out = {};
  for (const [name, value] of Object.entries(fields).slice(0, MAX_FIELDS)) {
    const key = contextText(name, 40);
    if (!key) continue;
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
    else if (typeof value === 'string' && value.trim())
      out[key] = contextText(value, 80);
  }
  return out;
}

function itemOf(raw) {
  const name = contextText(raw?.name, 120);
  if (!name) return null;
  const id =
    typeof raw.id === 'string' || Number.isFinite(raw.id)
      ? contextText(raw.id, 120)
      : '';
  return {
    key: contextText(raw.key, 200) || name,
    name,
    layerId: contextText(raw.layerId, 80),
    id,
    kind: contextText(raw.kind, 60),
    lat: finite(raw.lat),
    lon: finite(raw.lon),
    fields: fieldsOf(raw.fields),
    match: matchOf(raw.match, {
      layerId: contextText(raw.layerId, 80),
      id,
      name,
    }),
  };
}

/**
 * How Show on map finds an item: the spotlight field and value its caller
 * gives (`match: {field, value}`); else an aircraft by its callsign, the
 * name it is attached by; else its id. Null when there is nothing to match.
 */
function matchOf(raw, { layerId, id, name }) {
  const field = contextText(raw?.field, 40);
  const value = contextText(raw?.value, 120);
  if (/^[A-Za-z][A-Za-z0-9_]*$/.test(field) && value) return { field, value };
  if (!layerId) return null;
  if (AIRCRAFT_LAYERS.has(layerId)) return { field: 'callsign', value: name };
  return id ? { field: 'id', value: id } : null;
}

/** One source as kept: name, an http(s) link, a detail and a time. */
export function sourceOf(raw) {
  if (typeof raw === 'string') {
    const name = contextText(raw, 80);
    return name ? { name } : null;
  }
  const name = contextText(raw?.name, 80);
  if (!name) return null;
  const url =
    typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url)
      ? raw.url
      : null;
  return {
    name,
    ...(url ? { url } : {}),
    ...(contextText(raw.detail, 80)
      ? { detail: contextText(raw.detail, 80) }
      : {}),
    ...(Number.isFinite(raw.time) ? { time: raw.time } : {}),
  };
}

const sourcesOf = (raw) =>
  (Array.isArray(raw) ? raw : raw ? [raw] : []).map(sourceOf).filter(Boolean);

/**
 * The chips a `chat-attach` payload makes: the area's and the items'.
 * `fallbackSource(layerId)` names the data of items that come with none.
 * @returns {object[]} Entries `{key, kind, name, icon, ...}`.
 */
export function contextEntries(payload, { fallbackSource = () => null } = {}) {
  const entries = [];
  const area = payload?.area;
  const outline = outlineOf(area?.geometry);
  const areaName = contextText(area?.title, 120);
  if (outline && areaName)
    entries.push({
      key: `area:${contextText(area.id, 200) || areaName}`,
      kind: 'area',
      name: areaName,
      icon: 'crop_square',
      areaId: contextText(area.id, 200) || null,
      outline,
    });
  const items = (Array.isArray(payload?.items) ? payload.items : [])
    .slice(0, MAX_CONTEXT_ITEMS)
    .map(itemOf)
    .filter(Boolean);
  if (items.length) {
    const layers = [
      ...new Set(items.map((item) => item.layerId).filter(Boolean)),
    ];
    const name =
      contextText(payload.label, 120) ||
      tn(items.length, '{n} item', '{n} items', {
        n: formatNumber(items.length),
      });
    const given = sourcesOf(payload.source);
    entries.push({
      key: `items:${name}`,
      kind: 'items',
      name,
      icon:
        contextText(payload.icon, 40) ||
        (layers.length && layers.every((id) => AIRCRAFT_LAYERS.has(id))
          ? 'flight'
          : 'my_location'),
      items,
      sources: given.length
        ? given
        : layers.map((id) => sourceOf(fallbackSource(id))).filter(Boolean),
    });
  }
  return entries;
}

/** The context as the model reads it, after the person's question. */
export function contextData(entries) {
  return entries.map((entry) =>
    entry.kind === 'area'
      ? { kind: 'area', name: entry.name, geometry: entry.outline }
      : {
          kind: 'map-items',
          name: entry.name,
          count: entry.items.length,
          items: entry.items.map((item) => ({
            name: item.name,
            ...(item.layerId ? { layer: item.layerId } : {}),
            ...(item.id ? { id: item.id } : {}),
            ...(item.kind ? { kind: item.kind } : {}),
            ...(item.lat !== undefined ? { lat: item.lat } : {}),
            ...(item.lon !== undefined ? { lon: item.lon } : {}),
            ...item.fields,
          })),
        },
  );
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The attached items an answer names, by their names as whole words. */
export function namedItems(entries, text) {
  const answer = String(text ?? '');
  const seen = new Set();
  const named = [];
  for (const entry of entries) {
    if (entry.kind !== 'items') continue;
    for (const item of entry.items) {
      if (seen.has(item.key)) continue;
      const word = new RegExp(
        `(^|[^\\p{L}\\p{N}])${escapeRegExp(item.name)}(?![\\p{L}\\p{N}])`,
        'iu',
      );
      if (word.test(answer)) {
        seen.add(item.key);
        named.push(item);
      }
    }
  }
  return named;
}

/** The sources a tool result names: `source`, `sources`, or its coverage. */
export function resultSources(result) {
  const found = [...sourcesOf(result?.source), ...sourcesOf(result?.sources)];
  const layers =
    result?.coverage?.layersQueried ?? result?.detail?.coverage?.layersQueried;
  if (Array.isArray(layers))
    for (const layer of layers)
      if (typeof layer?.source === 'string' && layer.source)
        found.push(
          sourceOf({
            name: layer.source,
            ...(Number.isFinite(layer.lastUpdate)
              ? { time: layer.lastUpdate }
              : {}),
          }),
        );
  return found.filter(Boolean);
}

/** Sources once each, by name, in the order met. */
export function uniqueSources(list) {
  const byName = new Map();
  for (const source of list)
    if (source && !byName.has(source.name.toLowerCase()))
      byName.set(source.name.toLowerCase(), source);
  return [...byName.values()];
}

/** A time as the answer shows it: "21:33 UTC". */
export function utcTime(ms) {
  if (!Number.isFinite(ms)) return '';
  const at = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${two(at.getUTCHours())}:${two(at.getUTCMinutes())} UTC`;
}

/** A tool's name as a step reads: "analyst_query" → "Analyst query". */
export function stepLabel(name) {
  const words = String(name ?? '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : t('Tool');
}

/** The status line while the context holds chips. */
export const contextStatus = (count) =>
  tn(
    count,
    'Asking about {n} attached item',
    'Asking about {n} attached items',
    {
      n: formatNumber(count),
    },
  );

/** An answer's area as a run's scope: its outline, named and found by id. */
function areaScope(area) {
  const ring =
    area.outline.type === 'Polygon'
      ? area.outline.coordinates[0]
      : area.outline.coordinates[0]?.[0];
  const points = (ring ?? []).map(([lon, lat]) => ({ lat, lon }));
  // The ring's closing point repeats its first.
  const last = points.at(-1);
  if (
    points.length > 3 &&
    last.lat === points[0].lat &&
    last.lon === points[0].lon
  )
    points.pop();
  const markId =
    typeof area.id === 'string' && area.id.startsWith('drawn:')
      ? area.id.slice('drawn:'.length)
      : null;
  return {
    kind: 'aoi',
    geometry: 'polygon',
    positions: points,
    outline: area.outline,
    name: area.name,
    ...(area.id ? { areaId: area.id } : {}),
    ...(markId ? { markId, drawn: true } : {}),
  };
}

/**
 * What Save as a run keeps of an answer (workflows/runs.js `keep`): the
 * question as its title, the answer as its summary, its steps, and the
 * items it names as what it found, on its area.
 */
export function answerRun(answer) {
  return {
    workflowId: 'chat_answer',
    title: answer.question,
    scope: answer.area ? areaScope(answer.area) : { kind: 'global' },
    summary: answer.text,
    steps: answer.steps.map(({ label, status }) => ({
      label: { text: label },
      status,
    })),
    evidence: answer.named.map((item) => ({
      label: { text: item.name },
      ...(Number.isFinite(item.lat) && Number.isFinite(item.lon)
        ? { at: { lat: item.lat, lon: item.lon } }
        : {}),
      ...(item.layerId && item.id
        ? { open: { layerId: item.layerId, id: item.id } }
        : {}),
    })),
    origin: 'chat',
  };
}
