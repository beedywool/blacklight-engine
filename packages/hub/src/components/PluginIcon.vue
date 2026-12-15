<script setup lang="ts">
import { ref, watch } from 'vue';
import Icon from '@beedywool/kit/components/Icon.vue';

/** A plugin's own image, or a puzzle piece on a tonal tile when it has none (or it fails). */
const props = withDefaults(defineProps<{ src?: string; size?: number }>(), { size: 40 });
const failed = ref(false);
watch(
  () => props.src,
  () => (failed.value = false),
);
</script>

<template>
  <span class="plugin-icon" :style="{ '--size': `${size}px` }" aria-hidden="true">
    <img v-if="src && !failed" :src="src" alt="" @error="failed = true" />
    <Icon v-else name="plugin" :size="Math.round(size * 0.55)" />
  </span>
</template>

<style scoped>
.plugin-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size);
  height: var(--size);
  border-radius: 12px;
  background: var(--sch);
  color: var(--on-sv);
  overflow: hidden;
}
.plugin-icon img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
</style>
