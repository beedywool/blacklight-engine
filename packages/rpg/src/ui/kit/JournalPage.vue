<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { itemName, money, questText, tell } from './messages';
import { useRpg } from './use-rpg';

/** The quests of the party, those in progress first. */
const { rpg, read } = useRpg();
const quests = read(() => [
  ...rpg.quests.list('active'),
  ...rpg.quests.list('completed'),
  ...rpg.quests.list('failed'),
]);
const focused = shallowRef('');
const shown = computed(
  () => quests.value.find((q) => q.quest === focused.value) ?? quests.value[0],
);
const reward = computed(() => {
  const { money: coins, experience, items = {} } = shown.value?.definition.reward ?? {};
  return [
    ...(coins ? [money(coins)] : []),
    ...(experience ? [tell('rewardExperience', { amount: experience })] : []),
    ...Object.entries(items).map(
      ([item, count]) => `${itemName(rpg, item)} ${tell('count', { count: count ?? 0 })}`,
    ),
  ].join(', ');
});
</script>

<template>
  <div class="rpgk-split">
    <p v-if="quests.length === 0" class="rpgk-empty">{{ tell('noQuests') }}</p>
    <div v-else class="rpgk-list" data-bl-focus-group="wrap y">
      <button
        v-for="{ quest, status } in quests"
        :key="quest"
        class="rpgk-row"
        :class="{ 'rpgk-row--off': status !== 'active', 'rpgk-row--on': quest === shown?.quest }"
        data-bl-focus
        type="button"
        :data-quest="quest"
        @focus="focused = quest"
        @click="focused = quest"
      >
        <span>{{ questText(rpg, quest, 'name') }}</span>
        <small>{{ tell(status) }}</small>
      </button>
    </div>
    <section v-if="shown" class="rpgk-detail">
      <h3>{{ questText(rpg, shown.quest, 'name') }}</h3>
      <p>{{ questText(rpg, shown.quest, 'description') }}</p>
      <ol class="rpgk-steps">
        <li v-for="step in shown.done" :key="step" class="rpgk-steps__done">
          {{ questText(rpg, shown.quest, `steps.${step}`) }}
        </li>
        <li v-if="shown.status !== 'completed'">
          {{ questText(rpg, shown.quest, `steps.${shown.step}`) }}
        </li>
      </ol>
      <p v-if="reward" class="rpgk-muted">{{ tell('reward', { list: reward }) }}</p>
    </section>
  </div>
</template>
