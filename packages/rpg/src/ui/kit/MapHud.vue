<script setup lang="ts">
import { useInputDevice } from '@blacklight/ui';
import { useScreenFrame } from '../frame';
import { tell } from './messages';

/** What stays over a map: the cover of `fade`, and the menu button of touch screens. */
defineProps<{
  state: {
    blocked: boolean;
    cover: { opacity: number; duration: number; color: string };
  };
  menu: (() => void) | undefined;
}>();
const frame = useScreenFrame();
const { device } = useInputDevice();
</script>

<template>
  <div class="rpgk rpgk-hud" :style="frame">
    <button
      v-if="menu && device === 'touch' && !state.blocked"
      class="rpgk-hud__menu"
      type="button"
      @click="menu()"
    >
      {{ tell('menu') }}
    </button>
    <div
      class="rpgk-hud__cover"
      :style="{
        opacity: state.cover.opacity,
        background: state.cover.color || undefined,
        transitionDuration: `${state.cover.duration}ms`,
      }"
    />
  </div>
</template>
