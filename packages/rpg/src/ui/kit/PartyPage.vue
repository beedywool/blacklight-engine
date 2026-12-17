<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { Gauge } from '@blacklight/ui';
import { descriptionOf, nameOf } from '../battle/messages';
import MemberCard from './MemberCard.vue';
import { memberName, tell } from './messages';
import StatList from './StatList.vue';
import { useBack, useRpg } from './use-rpg';

/** Members, their levels, stats and skills. Picking two swaps their places. */
const { rpg, read } = useRpg();
const members = read(() => rpg.party.members);
const focused = shallowRef('');
const picked = shallowRef<string | undefined>();
const shown = computed(() => members.value.find((m) => m.id === focused.value) ?? members.value[0]);
const stats = read(() => (shown.value ? rpg.party.stats(shown.value.id) : { maxHp: 1 }));
const progress = read(() => shown.value && rpg.party.progress(shown.value.id));
const skills = read(() =>
  shown.value
    ? rpg.party.skills(shown.value.id).map((skill) => ({
        skill,
        name: nameOf(rpg.data, 'skills', skill),
        text: descriptionOf(rpg.data, 'skills', skill),
      }))
    : [],
);

function pick(id: string) {
  focused.value = id;
  if (members.value.length < 2) return;
  if (picked.value === undefined) {
    picked.value = id;
    return;
  }
  const ids = members.value.map((m) => m.id);
  const [a, b] = [ids.indexOf(picked.value), ids.indexOf(id)];
  if (a !== b) {
    const first = ids[Math.min(a, b)]!;
    const last = ids[Math.max(a, b)]!;
    rpg.party.move(last, Math.min(a, b));
    rpg.party.move(first, Math.max(a, b));
  }
  picked.value = undefined;
}
useBack(() => {
  if (picked.value === undefined) return false;
  picked.value = undefined;
  return true;
});
</script>

<template>
  <div class="rpgk-split">
    <div class="rpgk-list" data-bl-focus-group="wrap y">
      <MemberCard
        v-for="m in members"
        :id="m.id"
        :key="m.id"
        :on="picked === m.id"
        @click="pick(m.id)"
        @focus="focused = m.id"
      />
      <p v-if="members.length > 1" class="rpgk-muted">{{ tell('moveHint') }}</p>
    </div>
    <section v-if="shown && progress" class="rpgk-detail">
      <h3>{{ memberName(rpg, shown.id) }}</h3>
      <div class="rpgk-progress">
        <Gauge
          :value="progress.needed ? progress.gained : 1"
          :max="progress.needed || 1"
          :skewed="false"
        />
        <small>{{
          progress.needed
            ? tell('experience', { left: progress.needed - progress.gained })
            : tell('maxLevel')
        }}</small>
      </div>
      <StatList :stats="stats" />
      <template v-if="skills.length > 0">
        <h4>{{ tell('skills') }}</h4>
        <ul class="rpgk-skills">
          <li v-for="{ skill, name, text } in skills" :key="skill">
            <b>{{ name }}</b> <span class="rpgk-muted">{{ text }}</span>
          </li>
        </ul>
      </template>
    </section>
  </div>
</template>
