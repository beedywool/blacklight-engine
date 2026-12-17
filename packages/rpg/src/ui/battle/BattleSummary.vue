<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import { Button, Counter, useUiRuntime } from '@blacklight/ui';
import type { Battle, BattleResult, BattleSide } from '../../battle/index';
import { nameOf, say } from './messages';

const props = defineProps<{ battle: Battle; result: BattleResult; side: BattleSide }>();
const emit = defineEmits<{ done: [] }>();

const title = computed(() => {
  const { winner, outcome } = props.result;
  if (winner) return say(winner === props.side ? 'victory' : 'defeat');
  return say(outcome === 'fled' ? 'escaped' : 'draw');
});
const won = computed(() => props.result.winner === props.side);
const rewards = computed(() => props.result.rewards);
/** Counts up from 0 once shown. */
const count = ref({ experience: 0, money: 0 });
const root = useTemplateRef<HTMLElement>('root');
const { focus } = useUiRuntime();
onMounted(() => {
  count.value = rewards.value;
  // Left alone, focus would return to the last target, which is still on screen.
  focus.focus(focus.focusables(root.value)[0] ?? null, { sound: false });
});
const gains = computed(
  () => rewards.value.experience > 0 || rewards.value.money > 0 || rewards.value.items.length > 0,
);
</script>

<template>
  <div
    ref="root"
    class="rpg-summary"
    :class="{ 'rpg-summary--won': won }"
    role="dialog"
    :aria-label="title"
  >
    <div class="rpg-summary__band">
      <h2 class="rpg-summary__title">{{ title }}</h2>
    </div>
    <p v-if="result.reason" class="rpg-summary__reason">{{ say(result.reason) }}</p>
    <dl v-if="gains" class="rpg-summary__gains">
      <template v-if="rewards.experience > 0">
        <dt>{{ say('experience') }}</dt>
        <dd>+<Counter :value="count.experience" /></dd>
      </template>
      <template v-if="rewards.money > 0">
        <dt>{{ say('money') }}</dt>
        <dd>+<Counter :value="count.money" /></dd>
      </template>
      <template v-if="rewards.items.length > 0">
        <dt>{{ say('found') }}</dt>
        <dd>
          <span v-for="{ item, count } in rewards.items" :key="item" class="rpg-summary__item"
            >{{ nameOf(battle.data, 'items', item) }} ×{{ count }}</span
          >
        </dd>
      </template>
    </dl>
    <Button class="rpg-summary__button" @click="emit('done')">{{ say('continue') }}</Button>
  </div>
</template>
