import { defineStore } from 'pinia';
import { markRaw, shallowRef } from 'vue';
import { createOwners } from './owners.js';

/** How long a card's answer stands before it is asked again. */
export const IMAGERY_PASSES_FRESH_MS = 30 * 60_000;
/** How long a failed search waits before a card asks again. */
const RETRY_MS = 5 * 60_000;
/** Answers kept: the cards opened lately. */
const KEPT = 20;

/**
 * A card's place, as the key its answer is kept under: the item and its
 * outline, or the drawn shape and its figures, so a changed shape is a new
 * place. Null for a card without an identity.
 * @param {?object} card An entity card.
 * @returns {?string}
 */
export function imageryPassesKey(card) {
  const identity = card?.identity;
  if (identity?.id == null) return null;
  return [
    identity.layerId ?? '',
    String(identity.id),
    JSON.stringify(card.place?.drawn ?? card.outline ?? null),
  ].join('|');
}

/**
 * When Sentinel-2 and Landsat last flew over a card's place and when they
 * next will, as ImageryPasses shows it. The app connects the owner:
 * `load(card, signal)` answers a summary (src/workflows/imageryPasses.js
 * summarizeImageryPasses), or null for a place that has none; `show(card,
 * pick)` shows a pass's picture in Recent Imagery.
 */
export const useImageryPassesStore = defineStore('gev-imagery-passes', () => {
  const { connect, detach, act, ownerOf } = createOwners();
  /** By key: `{status: 'loading'|'ready'|'none'|'error', summary, atMs}`. */
  const entries = shallowRef(new Map());
  /** The search under way: one card at a time. */
  let asking = null;

  function put(key, entry) {
    const next = new Map(entries.value);
    next.delete(key);
    if (entry) next.set(key, markRaw(entry));
    while (next.size > KEPT) next.delete(next.keys().next().value);
    entries.value = next;
  }

  function due(entry, now) {
    if (!entry) return true;
    if (entry.status === 'loading') return false;
    const age = now - entry.atMs;
    if (entry.status === 'error') return age > RETRY_MS;
    if (age > IMAGERY_PASSES_FRESH_MS) return true;
    // The pass it counts down to is over: the next one is another pass.
    const soonest = entry.summary?.next?.[0];
    return Boolean(soonest && soonest.untilMs < now);
  }

  /**
   * Ask for a card's passes unless its answer still stands. A new card's
   * search stops the one before; that card asks again when it shows.
   * @param {object} card
   * @param {number} [now]
   */
  function request(card, now = Date.now()) {
    const key = imageryPassesKey(card);
    const owner = ownerOf('load');
    if (!key || !owner) return;
    const before = entries.value.get(key);
    if (!due(before, now)) return;
    if (asking && asking.key !== key) {
      asking.controller.abort();
      if (entries.value.get(asking.key)?.status === 'loading')
        put(asking.key, null);
    }
    const controller = new AbortController();
    const current = { key, controller };
    asking = current;
    // The last answer shows until the new one comes.
    put(key, {
      status: 'loading',
      summary: before?.summary ?? null,
      atMs: now,
    });
    let answer;
    try {
      answer = Promise.resolve(owner.actions.load(card, controller.signal));
    } catch (error) {
      answer = Promise.reject(error);
    }
    answer
      .then(
        (summary) => {
          if (controller.signal.aborted) return;
          put(key, {
            status: summary ? 'ready' : 'none',
            summary: summary ?? null,
            atMs: now,
          });
        },
        (error) => {
          if (controller.signal.aborted) return;
          console.warn('[ImageryPasses] search failed:', error);
          put(key, { status: 'error', summary: null, atMs: now });
        },
      )
      .finally(() => {
        if (asking === current) asking = null;
      });
  }

  /** A card's answer as it stands, or null. */
  function entry(card) {
    const key = imageryPassesKey(card);
    return key ? (entries.value.get(key) ?? null) : null;
  }

  /**
   * Show a pass's picture over the card's place.
   * @returns {boolean|Promise<boolean>} False with no owner to show it.
   */
  function show(card, pick) {
    return ownerOf('show') ? act('show', card, pick) : false;
  }

  return { connect, detach, request, entry, show, entries };
});
