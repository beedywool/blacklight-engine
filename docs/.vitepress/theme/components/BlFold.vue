<script setup lang="ts">
// A disclosure in place of <details> (the kit's M3Expand): the head toggles, the body folds open
// and shut in height. `::: details Title` in the Markdown renders to this (config.ts).
import { ref, useId } from 'vue';

const open = ref(false);
const id = useId();
</script>

<template>
  <div class="bl-fold" :class="{ open }">
    <button
      type="button"
      class="bl-fold__head st"
      :aria-expanded="open"
      :aria-controls="id"
      @click="open = !open"
    >
      <slot name="title" />
      <span class="ms bl-fold__chev" aria-hidden="true">expand_more</span>
    </button>
    <div :id="id" class="bl-fold__body" :inert="!open">
      <div class="bl-fold__inner">
        <div class="bl-fold__content"><slot /></div>
      </div>
    </div>
  </div>
</template>
