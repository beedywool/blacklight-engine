<script setup lang="ts">
import JournalPage from './JournalPage.vue';
import { tell } from './messages';
import Panel from './Panel.vue';

/** The journal as a screen of its own, for a game that opens it with a key. */
</script>

<template>
  <Panel :title="tell('journal')">
    <div class="rpgk-page"><JournalPage /></div>
  </Panel>
</template>
