<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue';
import { useUiRuntime } from '@blacklight/ui';
import { descriptionOf } from '../battle/messages';
import { itemName, memberName, slotName, tell } from './messages';
import StatList from './StatList.vue';
import { useBack, useRpg } from './use-rpg';

/** What each member wears, and what it could wear instead. */
const { rpg, read } = useRpg();
const { focus } = useUiRuntime();
const members = read(() => rpg.party.members);
const who = shallowRef(members.value[0]?.id ?? '');
const slot = shallowRef('');
/** Item the focus is on: `''` is "take off". */
const tried = shallowRef<string | undefined>();
const list = useTemplateRef<HTMLElement>('list');
const note = shallowRef('');

const member = computed(() => members.value.find((m) => m.id === who.value));
const worn = computed(() => (slot.value ? member.value?.equipment[slot.value] : undefined));
const choices = read(() =>
  rpg.bag
    .entries()
    .filter(
      ({ item, definition }) =>
        definition.equip?.slot === slot.value && rpg.party.canEquip(who.value, item),
    ),
);
const stats = read(() => (member.value ? rpg.party.stats(who.value) : { maxHp: 1 }));
const next = read(() => {
  if (!member.value || tried.value === undefined || !slot.value) return undefined;
  return rpg.party.preview(who.value, tried.value ? { item: tried.value } : { remove: slot.value });
});
const about = computed(() => {
  const item = tried.value ?? (slot.value ? worn.value : undefined);
  return item ? descriptionOf(rpg.data, 'items', item) : '';
});

async function refocus(selector: string) {
  await nextTick();
  const wanted =
    list.value?.querySelector<HTMLElement>(selector) ?? focus.focusables(list.value)[0];
  if (wanted) focus.focus(wanted, { sound: false });
}
async function open(name: string) {
  slot.value = name;
  tried.value = undefined;
  await refocus('[data-choice]');
}
async function close() {
  const { value } = slot;
  slot.value = '';
  tried.value = undefined;
  await refocus(`[data-slot="${value}"]`);
}
function wear(item: string) {
  const done = item ? rpg.party.equip(who.value, item) : rpg.party.unequip(who.value, slot.value);
  if (done) void close();
  else note.value = tell('bagFull');
}

useBack(() => {
  if (!slot.value) return false;
  void close();
  return true;
});
</script>

<template>
  <div class="rpgk-column">
    <div v-if="members.length > 1" class="rpgk-chips" data-bl-focus-group="wrap x">
      <button
        v-for="m in members"
        :key="m.id"
        class="rpgk-chip"
        :class="{ 'rpgk-chip--on': m.id === who }"
        data-bl-focus
        type="button"
        @click="((who = m.id), (slot = ''), (tried = undefined))"
      >
        {{ memberName(rpg, m.id) }}
      </button>
    </div>
    <div v-if="member" class="rpgk-split">
      <div ref="list" class="rpgk-list" data-bl-focus-group="wrap y">
        <template v-if="!slot">
          <button
            v-for="name in rpg.party.slots"
            :key="name"
            class="rpgk-row"
            data-bl-focus
            type="button"
            :data-slot="name"
            :data-bl-autofocus="name === rpg.party.slots[0] || undefined"
            @click="open(name)"
          >
            <small>{{ slotName(name) }}</small>
            <span>{{
              member.equipment[name] ? itemName(rpg, member.equipment[name]!) : tell('nothingWorn')
            }}</span>
          </button>
        </template>
        <template v-else>
          <button class="rpgk-row rpgk-row--back" data-bl-focus type="button" @click="close">
            ‹ {{ slotName(slot) }}
          </button>
          <button
            v-for="{ item, count } in choices"
            :key="item"
            class="rpgk-row"
            data-bl-focus
            data-choice
            type="button"
            :data-item="item"
            @focus="tried = item"
            @click="wear(item)"
          >
            <span>{{ itemName(rpg, item) }}</span>
            <span>{{ tell('count', { count }) }}</span>
          </button>
          <button
            v-if="worn"
            class="rpgk-row"
            data-bl-focus
            data-choice
            type="button"
            @focus="tried = ''"
            @click="wear('')"
          >
            {{ tell('takeOff') }} · {{ itemName(rpg, worn) }}
          </button>
          <p v-if="choices.length === 0" class="rpgk-muted">{{ tell('nothingToWear') }}</p>
        </template>
      </div>
      <section class="rpgk-detail">
        <h3>{{ memberName(rpg, who) }}</h3>
        <p v-if="about">{{ about }}</p>
        <StatList :stats="stats" :next="next" />
        <p class="rpgk-note" role="status">{{ note }}</p>
      </section>
    </div>
  </div>
</template>
