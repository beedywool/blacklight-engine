<script setup lang="ts">
import { tell } from './messages';
import Panel from './Panel.vue';
import SavePage from './SavePage.vue';

/**
 * The save slots as a screen of their own: `mode: 'save'` at a save point, `mode: 'load'` on the
 * title. Loading opens the map of the save.
 */
withDefaults(
  defineProps<{
    /** What the player came for. */
    mode?: 'save' | 'load';
  }>(),
  { mode: 'save' },
);
</script>

<template>
  <Panel :title="tell(mode === 'save' ? 'save' : 'loadTitle')">
    <div class="rpgk-page"><SavePage :mode="mode" /></div>
  </Panel>
</template>
