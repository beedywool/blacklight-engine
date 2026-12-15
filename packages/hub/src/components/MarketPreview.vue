<script setup lang="ts">
// A market item's screenshot, 16:9 with 12 px corners. Read through the Rust side when the card
// first shows (the window loads no image from the internet); the frame keeps its size meanwhile,
// so the card never jumps, and an unreadable screenshot leaves a quiet image glyph.
import { computed, ref } from 'vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import { previewOf } from '@/store';

const props = defineProps<{ name: string }>();
const src = computed(() => previewOf(props.name));
const failed = ref(false);
</script>

<template>
  <div class="preview" aria-hidden="true">
    <Transition name="fade">
      <img v-if="src && !failed" :key="src" :src="src" alt="" @error="failed = true" />
    </Transition>
    <Icon v-if="src === null || failed" name="image" :size="28" />
  </div>
</template>

<style scoped>
.preview {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  border-radius: 12px;
  background: var(--sch);
  color: var(--on-sv);
  overflow: hidden;
}
.preview img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fade-enter-active {
  transition: opacity 280ms var(--ease-decel);
}
.fade-enter-from {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .fade-enter-active {
    transition: none;
  }
}
</style>
