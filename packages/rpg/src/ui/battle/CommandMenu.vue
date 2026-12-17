<script lang="ts">
import type { Battle } from '../../battle/index';

/** Last entry used per page and unit, for the whole battle: attacking again is one press. */
const memories = new WeakMap<Battle, Map<string, string>>();
function memoryOf(battle: Battle): Map<string, string> {
  const memory = memories.get(battle) ?? new Map<string, string>();
  memories.set(battle, memory);
  return memory;
}
</script>

<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { t, useUiRuntime } from '@blacklight/ui';
import type { BattleCommand } from '../../battle/index';
import { needsTarget } from '../../battle/battle';
import type { MenuPage, MenuPick } from './menu';
import { descriptionOf, nameOf, say, unitName } from './messages';

const props = defineProps<{
  battle: Battle;
  unit: string;
  /** Tactics: where the unit will stand, so commands nobody can be reached with are grey. */
  from?: { column: number; row: number };
  /** Shows a button that closes the menu, for players without a `back` key. */
  cancellable?: boolean;
}>();
const emit = defineEmits<{ pick: [pick: MenuPick]; cancel: [] }>();
const page = defineModel<MenuPage>('page', { default: 'root' });

interface Entry {
  key: string;
  label: string;
  hint?: string;
  text?: string;
  disabled?: boolean;
  run: () => void;
}

const runtime = useUiRuntime();
const list = useTemplateRef<HTMLElement>('list');
const focused = shallowRef('');
const memory = memoryOf(props.battle);

function usable(command: BattleCommand): boolean {
  if (props.battle.checkCommand(props.unit, command)) return false;
  if (!props.battle.setup.board) return true;
  const use = props.battle.definitionOf(props.unit, command);
  return !use
    ? false
    : needsTarget(use)
      ? props.battle.targets(props.unit, command, props.from).length > 0
      : props.battle.affected(props.unit, command, undefined, props.from).length > 0;
}

const unit = computed(() => props.battle.unit(props.unit));
const bag = computed(() =>
  Object.entries(props.battle.state.items[unit.value.side]).filter(([item, count]) => {
    const use = props.battle.data.items[item]?.use;
    return (count ?? 0) > 0 && use && use.where !== 'menu';
  }),
);

const entries = computed<Entry[]>(() => {
  const { data } = props.battle;
  if (page.value === 'skills')
    return unit.value.skills.map((skill) => {
      const { cost = {} } = data.skills[skill]!;
      return {
        key: skill,
        label: nameOf(data, 'skills', skill),
        hint: [cost.mp && `${cost.mp} ${say('mp')}`, cost.hp && `${cost.hp} ${say('hp')}`]
          .filter(Boolean)
          .join(' '),
        text: descriptionOf(data, 'skills', skill),
        disabled: !usable({ type: 'skill', skill }),
        run: () => emit('pick', { type: 'skill', skill }),
      };
    });
  if (page.value === 'items')
    return bag.value.map(([item, count]) => ({
      key: item,
      label: nameOf(data, 'items', item),
      hint: `×${count}`,
      text: descriptionOf(data, 'items', item),
      disabled: !usable({ type: 'item', item }),
      run: () => emit('pick', { type: 'item', item }),
    }));
  const root: Entry[] = [
    {
      key: 'attack',
      label: say('attack'),
      disabled: !usable({ type: 'attack' }),
      run: () => emit('pick', { type: 'attack' }),
    },
  ];
  if (unit.value.skills.length > 0)
    root.push({ key: 'skills', label: say('skill'), run: () => (page.value = 'skills') });
  root.push({
    key: 'items',
    label: say('item'),
    disabled: bag.value.length === 0,
    run: () => (page.value = 'items'),
  });
  root.push({ key: 'guard', label: say('guard'), run: () => emit('pick', { type: 'guard' }) });
  if (props.battle.setup.board)
    root.push({ key: 'wait', label: say('wait'), run: () => emit('pick', { type: 'wait' }) });
  if (props.battle.setup.flee)
    root.push({ key: 'flee', label: say('flee'), run: () => emit('pick', { type: 'flee' }) });
  return root;
});
const shown = computed(() => entries.value.find((entry) => entry.key === focused.value));

const slot = () => `${props.unit}:${page.value}`;
watch(
  [page, () => props.unit],
  async () => {
    focused.value = '';
    await nextTick();
    const wanted = memory.get(slot());
    const buttons = runtime.focus.focusables(list.value);
    const button = buttons.find((b) => b.dataset.key === wanted) ?? buttons[0];
    if (button) runtime.focus.focus(button, { sound: false });
  },
  { immediate: true, flush: 'post' },
);

function pick(entry: Entry): void {
  if (entry.disabled) return;
  memory.set(slot(), entry.key);
  entry.run();
}
</script>

<template>
  <div class="rpg-menu" :class="`rpg-menu--${page}`">
    <p class="rpg-menu__who">
      <span>{{ unitName(battle.data, unit) }}</span>
      <button
        v-if="page !== 'root' || cancellable"
        class="rpg-menu__back"
        data-bl-focus
        @click="page === 'root' ? emit('cancel') : (page = 'root')"
      >
        ‹ {{ page === 'root' ? t('bl.common.back') : say(page === 'skills' ? 'skill' : 'item') }}
      </button>
    </p>
    <div ref="list" class="rpg-menu__list" data-bl-focus-group="wrap" role="menu">
      <button
        v-for="(entry, i) in entries"
        :key="entry.key"
        class="rpg-menu__entry"
        data-bl-focus
        role="menuitem"
        :style="{ '--i': i }"
        :data-key="entry.key"
        :aria-disabled="entry.disabled || undefined"
        @click="pick(entry)"
        @focus="focused = entry.key"
      >
        <span>{{ entry.label }}</span>
        <small v-if="entry.hint">{{ entry.hint }}</small>
      </button>
    </div>
    <p v-if="page !== 'root'" class="rpg-menu__text">{{ shown?.text }}</p>
  </div>
</template>
