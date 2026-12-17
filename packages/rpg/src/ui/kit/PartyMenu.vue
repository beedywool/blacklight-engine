<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { Tabs, useUiRuntime } from '@blacklight/ui';
import EquipPage from './EquipPage.vue';
import ItemsPage from './ItemsPage.vue';
import JournalPage from './JournalPage.vue';
import { tell } from './messages';
import Panel from './Panel.vue';
import PartyPage from './PartyPage.vue';
import SavePage from './SavePage.vue';
import { useRpg } from './use-rpg';

/**
 * The party menu: items, equipment, party, journal and save, one page at a time. `page` opens at
 * one of them.
 */
const props = defineProps<{
  /** Page shown first. */
  page?: 'items' | 'equipment' | 'party' | 'journal' | 'save';
}>();
const { rpg } = useRpg();
const { focus } = useUiRuntime();
const PAGES = {
  items: ItemsPage,
  equipment: EquipPage,
  party: PartyPage,
  journal: JournalPage,
  save: SavePage,
};
const pages = (Object.keys(PAGES) as (keyof typeof PAGES)[]).filter(
  (name) =>
    (name !== 'equipment' || rpg.party.slots.length > 0) &&
    (name !== 'journal' || Object.keys(rpg.config.quests ?? {}).length > 0) &&
    (name !== 'save' || rpg.config.saveAnywhere !== false),
);
const index = shallowRef(Math.max(0, pages.indexOf(props.page ?? 'items')));
const current = computed(() => pages[index.value]!);
const tabs = computed(() => pages.map((name) => tell(name)));
const body = useTemplateRef<HTMLElement>('body');

watch(index, async () => {
  await nextTick();
  const items = focus.focusables(body.value);
  const first = items.find((e) => e.hasAttribute('data-bl-autofocus')) ?? items[0];
  focus.focus(first ?? null, { sound: false });
  body.value?.closest('.rpgk')?.querySelector('.bl-tabs__tab--active')?.scrollIntoView?.({
    inline: 'center',
    block: 'nearest',
  });
});
</script>

<template>
  <Panel :title="tell('menu')" purse>
    <template #head><Tabs v-model="index" :tabs="tabs" /></template>
    <div ref="body" class="rpgk-page" :data-page="current">
      <component
        :is="PAGES[current]"
        :key="current"
        v-bind="current === 'save' ? { mode: 'save' } : {}"
      />
    </div>
  </Panel>
</template>
