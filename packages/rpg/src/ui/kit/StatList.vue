<script setup lang="ts">
import { computed } from 'vue';
import type { Stats } from '../../model/index';
import { statName, statsIn } from './messages';

/** Stats of a member, and how a change of equipment would move them. */
const props = defineProps<{ stats: Stats; next?: Stats }>();
const rows = computed(() =>
  statsIn(props.stats, props.next).map((stat) => {
    const now = props.stats[stat] ?? 0;
    return { stat, now, next: props.next?.[stat] ?? now };
  }),
);
</script>

<template>
  <dl class="rpgk-stats">
    <div v-for="{ stat, now, next: then } in rows" :key="stat">
      <dt>{{ statName(stat) }}</dt>
      <dd>
        {{ now }}
        <b v-if="then !== now" :class="then > now ? 'rpgk-up' : 'rpgk-down'"
          >{{ then > now ? '▲' : '▼' }} {{ then }}</b
        >
      </dd>
    </div>
  </dl>
</template>
