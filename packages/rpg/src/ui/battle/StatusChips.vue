<script setup lang="ts">
import type { RpgData, StatusName } from '../../model/index';
import { nameOf } from './messages';

defineProps<{ data: RpgData; statuses: StatusName[] }>();
</script>

<template>
  <span v-if="statuses.length > 0" class="rpg-chips">
    <span
      v-for="status in statuses"
      :key="status"
      class="rpg-chip"
      :class="`rpg-chip--${data.statuses[status]?.kind ?? 'ailment'}`"
      :style="{ background: data.statuses[status]?.color }"
      :aria-label="nameOf(data, 'statuses', status)"
      >{{ data.statuses[status]?.mark ?? nameOf(data, 'statuses', status).slice(0, 2) }}</span
    >
  </span>
</template>
