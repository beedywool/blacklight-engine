<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef } from 'vue';
import { onUiStep, useScreen, useUiRuntime, WorldAnchor, type WorldTarget } from '@blacklight/ui';
import {
  LocalController,
  type Battle,
  type BattleAction,
  type BattleCommand,
  type BattleController,
  type BattleEvent,
} from '../../battle/index';
import { useScreenFrame } from '../frame';
import BattleSummary from './BattleSummary.vue';
import BattlerSpot from './BattlerSpot.vue';
import CommandMenu from './CommandMenu.vue';
import { isCommand, type MenuPage, type MenuPick } from './menu';
import { say } from './messages';
import PartyCard from './PartyCard.vue';
import { Playback } from './playback';

const props = withDefaults(
  defineProps<{
    battle: Battle;
    /** Who decides for the other side: an online `Duel`, for instance. */
    controller?: BattleController;
    /** `party`: both sides on screen; `first-person`: only the opponents, the party as cards. */
    view?: 'party' | 'first-person';
    /** CSS background; `transparent` shows the scene behind. */
    background?: string;
    /** Picture of each actor and enemy, by definition name: an image URL. */
    images?: Record<string, string>;
    /** Units the scene draws itself: the object to put the bar, the cursor and the numbers on. */
    objects?: (unit: string) => WorldTarget | undefined;
    /** Called before each event is shown; a promise holds the next one back. */
    onEvent?: (event: BattleEvent) => void | Promise<void>;
    /** 2 is twice as fast, 0 shows everything at once. */
    speed?: number;
    /** Show hit points of the opponents. */
    enemyHp?: boolean;
    /** Show the result and the rewards before closing. */
    summary?: boolean;
  }>(),
  { view: 'party', background: '', speed: 1, enemyHp: true, summary: true },
);

const controller: BattleController = props.controller ?? new LocalController(props.battle);
const side = controller.side ?? 'party';
const { data } = props.battle;
const runtime = useUiRuntime();
const frame = useScreenFrame();
const root = useTemplateRef<HTMLElement>('root');
const playback = new Playback(props.battle, {
  side,
  speed: () => props.speed,
  onEvent: (event) => props.onEvent?.(event),
});

/** Unit the player decides for, and how far the decision is. */
const unit = shallowRef<string | null>(null);
const page = shallowRef<MenuPage>('root');
const aiming = shallowRef<BattleCommand | null>(null);
const aimedAt = shallowRef<string | null>(null);
const waiting = shallowRef(false);
const finished = shallowRef(false);
const seconds = shallowRef<number | undefined>();
let decide: ((actions: BattleAction[] | null) => void) | undefined;
let closed = false;

const screen = useScreen({
  onBack: () => {
    if (aiming.value) aiming.value = null;
    else if (page.value !== 'root') page.value = 'root';
    return true;
  },
});

const allies = computed(() => playback.units.filter((u) => u.side === side));
const foes = computed(() => playback.units.filter((u) => u.side !== side));
const order = computed(() => {
  // Read again at every turn.
  void playback.active.value;
  void unit.value;
  return props.battle.result || controller.side === null || props.controller
    ? []
    : props.battle.upcoming(7).map((id) => playback.unit(id));
});

/** Units that can be picked, and what picking the current one touches. */
const pickable = computed(() => {
  if (!unit.value || !aiming.value) return [];
  const targets = props.battle.targets(unit.value, aiming.value);
  return targets.length > 0 ? targets : props.battle.affected(unit.value, aiming.value);
});
const aimed = computed(() => {
  if (!unit.value || !aiming.value || !aimedAt.value) return [];
  return props.battle.affected(unit.value, aiming.value, aimedAt.value);
});

function marksOf(id: string) {
  return playback.marks.filter((mark) => mark.unit === id);
}

const spot = (u: (typeof playback.units)[number]) => ({
  data,
  unit: u,
  marks: marksOf(u.id),
  image: u.actor ? props.images?.[u.actor] : undefined,
  pickable: pickable.value.includes(u.id),
  aimed: aimed.value.includes(u.id) || playback.targets.value.includes(u.id),
  active: playback.active.value === u.id,
});

async function onMenu(pick: MenuPick): Promise<void> {
  if (!isCommand(pick)) {
    settle([{ type: pick.type, unit: unit.value! }]);
    return;
  }
  aiming.value = pick;
  aimedAt.value = null;
  await nextTick();
  const first = root.value?.parentElement?.querySelector<HTMLElement>(
    `[data-bl-focus][data-unit="${pickable.value[0]}"], [data-bl-focus][data-card="${pickable.value[0]}"]`,
  );
  if (first) runtime.focus.focus(first, { sound: false });
}

function pick(target: string): void {
  const command = aiming.value;
  if (!command || !unit.value || !pickable.value.includes(target)) return;
  const single = props.battle.targets(unit.value, command).length > 0;
  settle([{ ...command, unit: unit.value, ...(single ? { target } : {}) } as BattleAction]);
}

function settle(actions: BattleAction[] | null): void {
  const done = decide;
  decide = undefined;
  unit.value = null;
  aiming.value = null;
  aimedAt.value = null;
  page.value = 'root';
  done?.(actions);
}

function ask(id: string): Promise<BattleAction[] | null> {
  unit.value = id;
  playback.active.value = id;
  return new Promise((resolve) => (decide = resolve));
}

async function run(): Promise<void> {
  // A battle continued from a save has no opening to show.
  if (props.battle.log.actions.length === 0) await playback.play(props.battle.opening);
  while (!closed) {
    const [next] = controller.waiting();
    if (next) {
      const actions = await ask(next);
      if (closed) return;
      if (actions) controller.choose(actions);
      if (controller.waiting().length > 0) continue;
    }
    waiting.value = !!props.controller;
    const steps = await controller.next();
    waiting.value = false;
    if (steps.length === 0) break;
    for (const step of steps) await playback.play(step.events);
  }
  if (closed) return;
  if (props.summary) finished.value = true;
  else screen.close(props.battle.result);
}

onUiStep(() => {
  const left = controller.timeLeft;
  seconds.value = left === undefined ? undefined : Math.ceil(left / 1000);
  // The time to decide ran out, or the duel ended, while the menu was open.
  if (unit.value && !controller.waiting().includes(unit.value)) settle(null);
});
onMounted(() => void run());
onBeforeUnmount(() => {
  closed = true;
  playback.stop();
});
</script>

<template>
  <div
    ref="root"
    class="rpg-battle"
    :class="[`rpg-battle--${view}`, { 'rpg-battle--aiming': aiming, 'rpg-battle--over': finished }]"
    :style="frame"
  >
    <div
      class="rpg-battle__ground"
      :class="{ 'rpg-battle__ground--plain': !background }"
      :style="background ? { background } : {}"
    />
    <div class="rpg-battle__layout">
      <header class="rpg-top">
        <ol v-if="order.length > 0" class="rpg-order" :aria-label="say('next')">
          <li
            v-for="(u, i) in order"
            :key="i"
            class="rpg-order__unit"
            :class="[`rpg-order__unit--${u.side === side ? 'ally' : 'foe'}`]"
          >
            <span>{{ u.name }}</span>
          </li>
        </ol>
        <p class="rpg-message" aria-live="polite">
          {{ waiting ? say('waiting') : playback.message.value }}
        </p>
        <span v-if="seconds !== undefined" class="rpg-clock">{{
          say('seconds', { seconds })
        }}</span>
      </header>

      <main class="rpg-stage">
        <div class="rpg-row rpg-row--foes">
          <template v-for="u in foes" :key="u.id">
            <BattlerSpot
              v-if="!objects?.(u.id)"
              v-bind="spot(u)"
              :show-hp="enemyHp"
              @pick="pick(u.id)"
              @aim="aimedAt = u.id"
            />
          </template>
        </div>
        <div v-if="view === 'party'" class="rpg-row rpg-row--allies">
          <template v-for="u in allies" :key="u.id">
            <BattlerSpot
              v-if="!objects?.(u.id)"
              v-bind="spot(u)"
              @pick="pick(u.id)"
              @aim="aimedAt = u.id"
            />
          </template>
        </div>
      </main>

      <footer class="rpg-bottom">
        <div class="rpg-bottom__menu">
          <CommandMenu
            v-if="unit && !aiming"
            v-model:page="page"
            :battle="battle"
            :unit="unit"
            @pick="onMenu"
          />
          <button
            v-else-if="aiming"
            class="rpg-menu__back rpg-menu__back--aim bl-interactive"
            @click="aiming = null"
          >
            ‹ {{ $t('bl.common.back') }}
          </button>
        </div>
        <div class="rpg-party">
          <PartyCard
            v-for="u in allies"
            :key="u.id"
            :data="data"
            :unit="u"
            :marks="view === 'first-person' ? marksOf(u.id) : undefined"
            :active="playback.active.value === u.id"
            :pickable="pickable.includes(u.id)"
            :aimed="aimed.includes(u.id)"
            :focusable="view === 'first-person'"
            @pick="pick(u.id)"
            @aim="aimedAt = u.id"
          />
        </div>
      </footer>
    </div>
    <div v-if="playback.banner.value" class="rpg-banner">
      <span>{{ playback.banner.value }}</span>
    </div>
    <BattleSummary
      v-if="finished && battle.result"
      :battle="battle"
      :result="battle.result"
      :side="side"
      @done="screen.close(battle.result)"
    />
  </div>
  <template v-if="objects">
    <template v-for="u in [...foes, ...(view === 'party' ? allies : [])]" :key="u.id">
      <WorldAnchor v-if="objects(u.id)" :target="objects(u.id)!">
        <div class="rpg-anchored" :style="{ zoom: frame['--rpg-zoom' as keyof typeof frame] }">
          <BattlerSpot
            v-bind="spot(u)"
            bare
            :show-hp="enemyHp && u.side !== side"
            @pick="pick(u.id)"
            @aim="aimedAt = u.id"
          />
        </div>
      </WorldAnchor>
    </template>
  </template>
</template>
