<script setup lang="ts">
import { computed } from 'vue';
import { Gauge } from '@blacklight/ui';
import { nameOf } from '../battle/messages';
import { memberName, tell } from './messages';
import { useRpg } from './use-rpg';

/** A member with its points, for menus. */
const props = defineProps<{ id: string; on?: boolean }>();
const { rpg, read } = useRpg();
const member = read(() => rpg.party.find(props.id));
const stats = read(() => (rpg.party.find(props.id) ? rpg.party.stats(props.id) : { maxHp: 1 }));
const statuses = computed(() =>
  (member.value?.statuses ?? []).map((s) => nameOf(rpg.data, 'statuses', s.status)),
);
</script>

<template>
  <button
    v-if="member"
    class="rpgk-member"
    :class="{ 'rpgk-member--down': member.hp <= 0, 'rpgk-member--on': on }"
    data-bl-focus
    type="button"
    :data-member="id"
  >
    <span class="rpgk-member__name">
      <b>{{ memberName(rpg, id) }}</b>
      <small>{{ tell('level', { level: member.level }) }}</small>
    </span>
    <span class="rpgk-member__bar">
      <small>{{ tell('hp') }}</small>
      <Gauge :value="member.hp" :max="stats.maxHp" color="var(--rpgk-hp)" :skewed="false" />
      <span>{{ member.hp }}/{{ stats.maxHp }}</span>
    </span>
    <span v-if="stats.maxMp" class="rpgk-member__bar">
      <small>{{ tell('mp') }}</small>
      <Gauge :value="member.mp" :max="stats.maxMp" color="var(--rpgk-mp)" :skewed="false" />
      <span>{{ member.mp }}/{{ stats.maxMp }}</span>
    </span>
    <small v-if="statuses.length > 0" class="rpgk-member__status">{{ statuses.join(', ') }}</small>
    <slot />
  </button>
</template>
