<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue';
import { useUiRuntime } from '@blacklight/ui';
import type { UseRefusal } from '../../inventory/bag';
import { descriptionOf } from '../battle/messages';
import MemberCard from './MemberCard.vue';
import { itemName, tell } from './messages';
import { useBack, useRpg } from './use-rpg';

/** The bag: what it holds, what it is for, and on whom to use it. */
const { rpg, read } = useRpg();
const { focus } = useUiRuntime();
const entries = read(() => rpg.bag.entries());
const members = read(() => rpg.party.members.map((m) => m.id));
const chosen = shallowRef('');
const aiming = shallowRef(false);
const note = shallowRef('');
const list = useTemplateRef<HTMLElement>('list');
const targets = useTemplateRef<HTMLElement>('targets');

const shown = computed(
  () => entries.value.find((e) => e.item === chosen.value) ?? entries.value[0],
);
const REASONS: Record<UseRefusal, () => string> = {
  none: () => '',
  'not-usable': () => tell('notUsable'),
  'target-needed': () => '',
  'no-effect': () => tell('noEffect'),
};

async function toList() {
  aiming.value = false;
  await nextTick();
  const row =
    list.value?.querySelector<HTMLElement>(`[data-item="${chosen.value}"]`) ??
    focus.focusables(list.value)[0];
  if (row) focus.focus(row, { sound: false });
}

async function pick(item: string) {
  chosen.value = item;
  note.value = '';
  if (!rpg.bag.usable(item)) {
    note.value = tell('notUsable');
    return;
  }
  if (!rpg.bag.needsMember(item)) return use();
  aiming.value = true;
  await nextTick();
  const first = focus.focusables(targets.value)[0];
  if (first) focus.focus(first);
}

function use(member?: string) {
  const item = chosen.value;
  const result = rpg.bag.use(item, member);
  note.value = result.used ? '' : REASONS[result.reason]();
  if (!rpg.bag.has(item)) void toList();
}

useBack(() => {
  if (!aiming.value) return false;
  void toList();
  return true;
});
</script>

<template>
  <div class="rpgk-split">
    <p v-if="entries.length === 0" class="rpgk-empty">{{ tell('noItems') }}</p>
    <div v-else ref="list" class="rpgk-list" data-bl-focus-group="wrap y">
      <button
        v-for="{ item, count } in entries"
        :key="item"
        class="rpgk-row"
        :class="{
          'rpgk-row--on': aiming && item === chosen,
          'rpgk-row--off': !rpg.bag.usable(item),
        }"
        :data-item="item"
        data-bl-focus
        type="button"
        @click="pick(item)"
        @focus="((chosen = item), (note = ''))"
      >
        <span>{{ itemName(rpg, item) }}</span>
        <span>{{ tell('count', { count }) }}</span>
      </button>
    </div>
    <section v-if="shown" class="rpgk-detail">
      <h3>{{ itemName(rpg, shown.item) }}</h3>
      <p>{{ descriptionOf(rpg.data, 'items', shown.item) }}</p>
      <p v-if="shown.definition.key" class="rpgk-muted">{{ tell('keyItem') }}</p>
      <template v-if="aiming">
        <p class="rpgk-muted">{{ tell('useOn') }}</p>
        <div ref="targets" class="rpgk-members" data-bl-focus-group="wrap">
          <MemberCard v-for="id in members" :id="id" :key="id" @click="use(id)" />
        </div>
      </template>
      <p class="rpgk-note" role="status">{{ note }}</p>
    </section>
  </div>
</template>
