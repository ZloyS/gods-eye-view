<script setup>
// A site's or drawn shape's card: when Sentinel-2 or Landsat last flew over
// it, with Image for that day, and when each family next will, counting
// down. A pass is a flyover, not a picture: the day may be cloudy.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../../../i18n/index.js';
import { contextAgeText, passCountdownText } from '../../contextTime.js';
import { imageryPassesKey, useImageryPassesStore } from '../../stores/imageryPasses.js';
import UiButton from '../../kit/UiButton.vue';
import UiIcon from '../../kit/UiIcon.vue';

const props = defineProps({ card: { type: Object, required: true } });
const store = useImageryPassesStore();
/** Within the hour a countdown reads in seconds ("in 12:34"). */
const SECONDS_WITHIN_MS = 3_600_000;
const now = ref(Date.now());
let timer = null;

function ask() {
  now.value = Date.now();
  store.request(props.card, now.value);
}
watch(() => imageryPassesKey(props.card), ask, { immediate: true });

const entry = computed(() => store.entry(props.card));
const summary = computed(() => entry.value?.summary ?? null);

// The countdowns tick each second within the hour of the next pass and each
// minute before it; a pass gone by asks again.
function schedule() {
  clearTimeout(timer);
  const soonest = summary.value?.next?.[0];
  const near = soonest && soonest.atMs - Date.now() < SECONDS_WITHIN_MS;
  timer = setTimeout(
    () => {
      ask();
      schedule();
    },
    near ? 1_000 : 60_000,
  );
}
watch(() => summary.value?.next?.[0]?.atMs, schedule);
onMounted(schedule);
onBeforeUnmount(() => clearTimeout(timer));

/** The passes still to come or under way: one just over is not "next". */
const upcoming = computed(() =>
  (summary.value?.next ?? []).filter((pass) => pass.untilMs >= now.value),
);
const lastText = computed(() => {
  const last = summary.value?.last;
  return last
    ? t('{name} flew over {ago}', {
        name: last.name,
        ago: contextAgeText(now.value - last.atMs),
      })
    : '';
});
const nextText = computed(() => {
  const next = upcoming.value;
  return next.length
    ? t('Next: {passes}', {
        passes: next
          // A narrow card wraps between passes, never inside one.
          .map((pass) =>
            t('{name} {when}', {
              name: pass.name,
              when: passCountdownText(now.value, pass.atMs, pass.untilMs),
            }).replace(/ /g, '\u00a0'),
          )
          .join(' · '),
      })
    : '';
});
const note = computed(() => {
  const status = entry.value?.status;
  if (summary.value && (lastText.value || nextText.value)) return '';
  if (status === 'loading') return t('Working out passes…');
  if (status === 'error') return t('Passes unavailable');
  if (status === 'ready') return t('No Sentinel-2 or Landsat pass within 10 days');
  return '';
});
const shown = computed(() => Boolean(note.value || lastText.value || nextText.value));

function openImage() {
  const pick = summary.value?.last?.imagery;
  if (pick) void store.show(props.card, pick);
}
</script>

<template>
  <section v-if="shown" class="imagery-passes" :aria-label="t('Free imagery passes')">
    <p v-if="note" class="imagery-passes__note">{{ note }}</p>
    <div v-if="lastText" class="imagery-passes__last">
      <span class="imagery-passes__last-text">{{ lastText }}</span>
      <UiButton
        v-if="summary?.last?.imagery"
        variant="action"
        size="compact"
        class="imagery-passes__image"
        data-imagery-pass-image
        :title="t('Show the image {name} took on {day} in Recent Imagery', { name: summary.last.name, day: summary.last.imagery.day })"
        @click="openImage"
        ><UiIcon name="satellite_alt" :size="14" />{{ t('Image') }}</UiButton
      >
    </div>
    <p v-if="nextText" class="imagery-passes__next">{{ nextText }}</p>
  </section>
</template>
