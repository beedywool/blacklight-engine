<script setup lang="ts">
import { Gauge } from '@blacklight/ui';
import type { RpgData } from '../../model/index';
import BattlerFigure from './BattlerFigure.vue';
import type { FloatingMark, ShownUnit } from './playback';
import StatusChips from './StatusChips.vue';

defineProps<{
  data: RpgData;
  unit: ShownUnit;
  marks: readonly FloatingMark[];
  /** Image URL; the placeholder figure when left out. */
  image?: string;
  /** The game draws the figure itself: only the bar, the cursor and the numbers are shown. */
  bare?: boolean;
  /** Can be picked now. */
  pickable?: boolean;
  /** Would be touched by the command being aimed. */
  aimed?: boolean;
  active?: boolean;
  showHp?: boolean;
}>();
const emit = defineEmits<{ pick: []; aim: [] }>();
</script>

<template>
  <div
    class="rpg-spot"
    :class="[
      `rpg-spot--${unit.side}`,
      `rpg-spot--${unit.pose}`,
      {
        'rpg-spot--fallen': unit.hp <= 0 || unit.fled,
        'rpg-spot--down': unit.down,
        'rpg-spot--guarding': unit.guarding,
        'rpg-spot--aimed': aimed,
        'rpg-spot--active': active,
        'rpg-spot--bare': bare,
      },
    ]"
    :data-unit="unit.id"
    :data-bl-focus="pickable ? '' : undefined"
    :role="pickable ? 'button' : undefined"
    :aria-label="unit.name"
    @click="pickable && emit('pick')"
    @focus="emit('aim')"
  >
    <div v-if="!bare" class="rpg-spot__body">
      <img v-if="image" class="rpg-figure" :src="image" alt="" />
      <BattlerFigure v-else :seed="unit.actor ?? unit.name" :side="unit.side" />
    </div>
    <div class="rpg-spot__label">
      <span class="rpg-spot__name">{{ unit.name }}</span>
      <StatusChips :data="data" :statuses="unit.statuses" />
      <Gauge v-if="showHp" :value="unit.hp" :max="unit.maxHp" class="rpg-bar" />
    </div>
    <span class="rpg-spot__cursor" aria-hidden="true" />
    <span
      v-for="(mark, i) in marks"
      :key="mark.id"
      class="rpg-mark"
      :class="`rpg-mark--${mark.kind}`"
      :style="{ '--i': i }"
      >{{ mark.text }}</span
    >
  </div>
</template>
