<script setup lang="ts">
// The state of a running preview as a chip: paused and loading outlined, running tonal, an error
// on the error container (the only red, since something is wrong).
import { computed } from 'vue';

const props = defineProps<{ status: 'idle' | 'loading' | 'running' | 'error' }>();

const look = computed(
  () =>
    ({
      idle: { text: 'Paused', icon: 'pause', kind: 'chip-outline' },
      loading: { text: 'Loading', icon: 'schedule', kind: 'chip-outline' },
      running: { text: 'Running', icon: 'play_arrow', kind: '' },
      error: { text: 'Error', icon: 'error', kind: 'tone-bad' },
    })[props.status],
);
</script>

<template>
  <span class="chip bl-status" :class="look.kind">
    <span class="ms" :class="{ filled: status === 'running' }" aria-hidden="true">{{
      look.icon
    }}</span>
    {{ look.text }}
  </span>
</template>

<style scoped>
.bl-status {
  flex: none;
}
</style>
