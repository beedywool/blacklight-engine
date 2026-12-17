<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue';
import { MenuList, t, useGame, useI18n, useUi } from '@blacklight/ui';
import { SaveScreen, useScreenFrame } from '@blacklight/rpg/ui';
import { rpgFor } from '../data/rpg';

const game = useGame();
const ui = useUi();
const i18n = useI18n();
// Lengths below are the same on a phone and on a television.
const frame = useScreenFrame();
const saves = shallowRef<number>();
const sound = shallowRef(game.audio.volume('master') > 0);
onMounted(async () => (saves.value = (await game.save.screenSlots().list()).length));

const start = computed(() => [
  { label: t('title.new'), value: 'new' as const },
  { label: t('title.continue'), value: 'continue' as const, disabled: !saves.value },
]);
const items = computed(() => [
  // The first entry has the focus: someone who comes back continues with one press.
  ...(saves.value ? start.value.toReversed() : start.value),
  {
    label: t('title.language'),
    value: 'language' as const,
    hint: i18n.languageName(i18n.locale.value, true),
  },
  {
    label: t('title.sound'),
    value: 'sound' as const,
    hint: t(sound.value ? 'title.on' : 'title.off'),
  },
]);

const actions = {
  new: () => rpgFor(game).newGame(),
  continue: () => ui.push(SaveScreen, { mode: 'load' }),
  language: () => {
    const { available, locale } = i18n;
    const next = (available.indexOf(locale.value) + 1) % available.length;
    return i18n.setLocale(available[next]!);
  },
  sound: () => {
    sound.value = !sound.value;
    game.audio.volume('master', sound.value ? 1 : 0);
  },
};
</script>

<template>
  <div class="title" :style="frame">
    <h1 class="title__name">{{ t('title.name') }}</h1>
    <MenuList
      v-if="saves !== undefined"
      class="title__menu"
      :items="items"
      :skewed="false"
      @select="actions[$event]()"
    />
  </div>
</template>

<style scoped>
.title {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  box-sizing: border-box;
  padding: calc(40px + var(--rpg-safe-top)) calc(24px + var(--rpg-safe-right))
    calc(32px + var(--rpg-safe-bottom)) calc(48px + var(--rpg-safe-left));
  color: var(--bl-color-text);
}
.title__name {
  max-width: 9em;
  margin: 0;
  font: 800 68px/1.02 var(--bl-font-display);
  letter-spacing: -1px;
  color: #fff6dc;
  text-shadow:
    0 3px 0 #3b2b46,
    0 0 24px rgb(59 43 70 / 60%);
}
.title__menu {
  gap: 4px;
  font-size: 28px;
  font-weight: 700;
}
.title__menu :deep(.bl-menu__row) {
  align-items: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--bl-radius);
  background: rgb(29 26 46 / 72%);
}
.title__menu :deep(.bl-menu__hint) {
  font-size: 0.75em;
}
.title__menu :deep(.bl-menu__item--focused .bl-menu__row) {
  color: var(--bl-color-on-primary);
  background: var(--bl-color-primary);
  filter: none;
  transform: translateX(10px);
}
@container rpg-frame (width < 640px) {
  .title__name {
    font-size: 52px;
  }
}
@container rpg-frame (height < 480px) {
  .title {
    flex-direction: row;
    align-items: flex-end;
    padding-block: 24px;
  }
  .title__name {
    align-self: flex-start;
    font-size: 48px;
  }
}
</style>
