<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from 'vue';
import { useScreen } from '../composables';
import { t } from '../i18n';
import type { MatchSearchView } from '../matchmaking';
import InputPrompt from '../components/InputPrompt.vue';
import Button from '../widgets/Button.vue';

/**
 * Waiting screen of an online match (MM-04): time waited, players found, cancel, and what went wrong.
 * Closes with `'found'`, `'cancelled'`, `'retry'` or `'failed'`.
 */
const props = defineProps<{
  /** The search to show, from `findMatch()` of `@blacklight/net`. */
  search: MatchSearchView;
  /** Name of the mode, above the time. */
  mode?: string;
}>();

const status = shallowRef(props.search.status);
const failed = computed(() => status.value.phase === 'failed');
const screen = useScreen({
  enter: 'fade',
  leave: 'fade',
  onBack: () => {
    if (failed.value) screen.close('failed');
    else cancel();
    return true;
  },
});

let closed = false;
function close(result: 'found' | 'cancelled' | 'retry' | 'failed') {
  if (closed) return;
  closed = true;
  screen.close(result);
}

function cancel() {
  // The last moment: the match began, there is nothing left to cancel.
  props.search.cancel();
  if (props.search.status.phase === 'done') close('found');
  else close('cancelled');
}

function follow() {
  status.value = props.search.status;
  if (status.value.phase === 'done') close('found');
  else if (status.value.error?.code === 'cancelled') close('cancelled');
}
const off = props.search.events.on('status', follow);
follow();
onBeforeUnmount(() => {
  off();
  // Closed from elsewhere (the scene ended): nobody waits any more.
  if (!closed) props.search.cancel();
});

const clock = computed(() => {
  const { waited } = status.value;
  return `${Math.floor(waited / 60)}:${String(waited % 60).padStart(2, '0')}`;
});
const REASONS = [
  'timeout',
  'closed',
  'relay',
  'refused',
  'version',
  'busy',
  'penalty',
  'not-accepted',
  'latency',
];
const reason = computed(() => {
  const code = status.value.error?.code ?? '';
  return t(`bl.match.error.${REASONS.includes(code) ? code : 'other'}`, {
    wait: status.value.error?.wait ?? 0,
  });
});
const asked = computed(() => status.value.phase === 'accepting' && !status.value.accepted);
/** One dot per player of the match, filled when they arrive. */
const seats = computed(() =>
  Array.from({ length: status.value.players }, (_, i) => i < status.value.arrived),
);
</script>

<template>
  <div class="bl-match" :data-phase="status.phase">
    <h1 class="bl-match__title">{{ t(failed ? 'bl.match.failed' : 'bl.match.title') }}</h1>
    <p v-if="mode" class="bl-match__mode">{{ mode }}</p>
    <template v-if="!failed">
      <div class="bl-match__time" role="timer">{{ asked ? (status.left ?? '') : clock }}</div>
      <p class="bl-match__phase" aria-live="polite">{{ t(`bl.match.${status.phase}`) }}</p>
      <div v-if="seats.length" class="bl-match__seats">
        <span
          v-for="(here, i) in seats"
          :key="i"
          class="bl-match__seat"
          :class="{ 'bl-match__seat--here': here }"
        />
        <span class="bl-match__count">{{ status.arrived }} / {{ status.players }}</span>
      </div>
      <p v-if="status.bots" class="bl-match__waiting">
        {{ t('bl.match.bots', { count: status.bots }) }}
      </p>
      <p v-if="!seats.length && status.waiting > 0" class="bl-match__waiting">
        {{ t('bl.match.waiting', { count: status.waiting }) }}
      </p>
      <div v-if="asked" class="bl-match__actions" data-bl-focus-group>
        <Button key="accept" autofocus @click="search.accept?.()">{{
          t('bl.match.accept')
        }}</Button>
        <Button key="decline" variant="secondary" @click="cancel">{{
          t('bl.match.decline')
        }}</Button>
      </div>
      <div v-else class="bl-match__actions">
        <Button key="cancel" variant="secondary" autofocus @click="cancel">{{
          t('bl.match.cancel')
        }}</Button>
      </div>
    </template>
    <template v-else>
      <p class="bl-match__phase" role="alert">{{ reason }}</p>
      <div class="bl-match__actions" data-bl-focus-group>
        <Button key="retry" autofocus @click="close('retry')">{{ t('bl.match.retry') }}</Button>
        <Button key="leave" variant="secondary" @click="close('failed')">{{
          t('bl.common.back')
        }}</Button>
      </div>
    </template>
    <div class="bl-match__prompts">
      <InputPrompt
        action="back"
        :label="t(failed ? 'bl.common.back' : asked ? 'bl.match.decline' : 'bl.match.cancel')"
        :size="40"
      />
    </div>
  </div>
</template>
