<script setup lang="ts">
import { Gauge } from '@blacklight/ui';
import type { RpgData } from '../../model/index';
import { say } from './messages';
import type { FloatingMark, ShownUnit } from './playback';
import StatusChips from './StatusChips.vue';

defineProps<{
  data: RpgData;
  unit: ShownUnit;
  /** Numbers shown on the card, when there is no figure to carry them. */
  marks?: readonly FloatingMark[];
  active?: boolean;
  pickable?: boolean;
  aimed?: boolean;
  /** Reachable with directions; off when the unit's figure is the target. */
  focusable?: boolean;
}>();
const emit = defineEmits<{ pick: []; aim: [] }>();
</script>

<template>
  <div
    class="rpg-card"
    :class="{
      'rpg-card--active': active,
      'rpg-card--aimed': aimed,
      'rpg-card--fallen': unit.hp <= 0,
      'rpg-card--hurt': unit.pose === 'hurt',
      'bl-interactive': pickable,
    }"
    :data-card="unit.id"
    :data-bl-focus="pickable && focusable ? '' : undefined"
    :aria-label="unit.name"
    @click="pickable && emit('pick')"
    @focus="emit('aim')"
  >
    <div class="rpg-card__top">
      <span class="rpg-card__name">{{ unit.name }}</span>
      <StatusChips :data="data" :statuses="unit.statuses" />
    </div>
    <div class="rpg-card__row">
      <span class="rpg-card__key">{{ say('hp') }}</span>
      <Gauge :value="unit.hp" :max="unit.maxHp" class="rpg-bar" />
      <span class="rpg-card__value">{{ unit.hp }}</span>
    </div>
    <div v-if="unit.maxMp > 0" class="rpg-card__row">
      <span class="rpg-card__key">{{ say('mp') }}</span>
      <Gauge :value="unit.mp" :max="unit.maxMp" class="rpg-bar rpg-bar--mp" />
      <span class="rpg-card__value">{{ unit.mp }}</span>
    </div>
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
