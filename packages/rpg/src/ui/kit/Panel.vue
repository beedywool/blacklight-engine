<script setup lang="ts">
import { InputPrompt, useInputDevice, useScreen } from '@blacklight/ui';
import { useScreenFrame } from '../frame';
import { money, tell } from './messages';
import { useRpg } from './use-rpg';

/** The frame every menu of the kit shares: a title or tabs, the money, a way out. */
defineProps<{ title?: string; purse?: boolean }>();
const screen = useScreen();
const frame = useScreenFrame();
const { rpg, read } = useRpg();
const { device } = useInputDevice();
const coins = read(() => money(rpg.money));
</script>

<template>
  <div class="rpgk rpgk-panel" :style="frame" role="dialog" :aria-label="title">
    <header class="rpgk-panel__head">
      <slot name="head"
        ><h2>{{ title }}</h2></slot
      >
      <span v-if="purse" class="rpgk-panel__money">{{ coins }}</span>
      <button
        class="rpgk-panel__close"
        type="button"
        :aria-label="tell('close')"
        @click="screen.close()"
      >
        ×
      </button>
    </header>
    <main class="rpgk-panel__body"><slot /></main>
    <footer v-if="device !== 'touch'" class="rpgk-panel__foot">
      <slot name="foot" />
      <InputPrompt action="back" :label="tell('back')" :size="26" />
    </footer>
  </div>
</template>
