<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { onUiStep, useScreen, useUiRuntime, WorldAnchor } from '@blacklight/ui';
import { useScreenFrame } from '../frame';
import BattleSummary from './BattleSummary.vue';
import BattlerSpot from './BattlerSpot.vue';
import CommandMenu from './CommandMenu.vue';
import type { MenuPage } from './menu';
import { nameOf, say } from './messages';
import PartyCard from './PartyCard.vue';
import type { TacticsView } from './tactics-view';

const props = defineProps<{ view: TacticsView }>();
// Fixed for the screen's life: the view opens a new one when a snapshot is restored.
const { view } = props;
const { hud, battle, playback } = view;
const { data } = battle;
const side = view.controller!.side ?? 'party';
const frame = useScreenFrame();
const runtime = useUiRuntime();
const pad = useTemplateRef<HTMLElement>('pad');
const page = shallowRef<MenuPage>('root');
const seconds = shallowRef<number | undefined>();
const online = view.controller!.timeLeft !== undefined || side !== 'party';

useScreen({
  enter: 'fade',
  leave: 'fade',
  onBack: () => {
    if (hud.mode === 'menu' && page.value !== 'root') page.value = 'root';
    else return view.cancel();
    return true;
  },
});

/** The map is steered: directions move its cursor instead of the focus. */
const steering = computed(() => ['select', 'move', 'target'].includes(hud.mode));
watch(
  steering,
  async (on) => {
    page.value = 'root';
    if (!on) return;
    await nextTick();
    if (pad.value) runtime.focus.focus(pad.value, { sound: false });
  },
  { immediate: true },
);

const zoom = computed(() => frame.value['--rpg-zoom' as keyof typeof frame.value] as string);
const hovered = computed(() => {
  // Follows the events shown, not only the cursor.
  const unit = view.unitAt(hud.cursor);
  return unit ? playback.unit(unit.id) : undefined;
});
const acting = computed(() =>
  hud.mode === 'menu' && hud.unit ? playback.unit(hud.unit) : hovered.value,
);
const ground = computed(() => {
  const board = battle.setup.board!;
  const id = board.terrain[hud.cursor.row * board.columns + hud.cursor.column]!;
  const { defense = 0, evasion = 0, heal = 0, cost = 1 } = data.terrains[id] ?? {};
  return {
    name: nameOf(data, 'terrains', id),
    notes: [
      typeof cost === 'number' && cost > 1 && say('terrainCost', { value: cost }),
      defense && say('terrainDefense', { value: defense }),
      evasion && say('terrainEvasion', { value: evasion }),
      heal && say('terrainHeal', { value: heal }),
    ].filter((note): note is string => !!note),
  };
});
const forecast = computed(() => {
  const target = hud.mode === 'target' && hovered.value;
  if (!target || !hud.aimed.includes(target.id)) return undefined;
  return battle.forecast(hud.unit!, hud.command!, target.id);
});
const ready = computed(() => hud.mode === 'target' && hud.aimed.length > 0);

function marksOf(id: string) {
  return playback.marks.filter((mark) => mark.unit === id);
}

onUiStep(() => {
  const left = view.controller!.timeLeft;
  seconds.value = left === undefined ? undefined : Math.ceil(left / 1000);
});
</script>

<template>
  <div class="rpg-units">
    <WorldAnchor
      v-for="u in playback.units"
      v-show="!u.fled"
      :key="u.id"
      :target="view.figure(u.id)!"
      align="top"
    >
      <div class="rpg-anchored" :style="{ zoom }">
        <BattlerSpot
          :data="data"
          :unit="u"
          :marks="marksOf(u.id)"
          bare
          :show-hp="u.hp > 0"
          :active="playback.active.value === u.id"
        />
      </div>
    </WorldAnchor>
  </div>
  <div class="rpg-tactics" :class="`rpg-tactics--${hud.mode}`" :style="frame">
    <button
      v-if="steering"
      ref="pad"
      class="rpg-pad"
      data-bl-focus
      tabindex="-1"
      :aria-label="ground.name"
      @click="view.pick()"
      @bl-navigate="
        $event.preventDefault();
        view.steer($event.detail.direction);
      "
    />
    <div data-bl-tabs hidden @bl-tab="view.cycle($event.detail)" />
    <header class="rpg-top">
      <p class="rpg-message" aria-live="polite">
        {{
          hud.mode === 'idle' && online
            ? playback.message.value || say('waiting')
            : playback.message.value
        }}
      </p>
      <span v-if="seconds !== undefined" class="rpg-clock">{{ say('seconds', { seconds }) }}</span>
    </header>

    <footer class="rpg-bottom">
      <div class="rpg-bottom__menu">
        <CommandMenu
          v-if="hud.mode === 'menu' && hud.unit"
          v-model:page="page"
          :battle="battle"
          :unit="hud.unit"
          :from="hud.from!"
          :cancellable="view.canCancel"
          @pick="view.command($event)"
          @cancel="view.cancel()"
        />
        <div v-else-if="hud.mode === 'phase'" class="rpg-menu">
          <div class="rpg-menu__list" data-bl-focus-group="wrap">
            <button class="rpg-menu__entry" data-bl-focus @click="view.endPhase()">
              <span>{{ say('endPhase') }}</span>
            </button>
            <button class="rpg-menu__entry" data-bl-focus @click="view.cancel()">
              <span>{{ $t('bl.common.back') }}</span>
            </button>
          </div>
        </div>
        <template v-else-if="steering">
          <button
            v-if="view.canCancel"
            class="rpg-menu__back rpg-menu__back--aim bl-interactive"
            @click="view.cancel()"
          >
            ‹ {{ $t('bl.common.back') }}
          </button>
          <button
            v-if="hud.mode === 'select'"
            class="rpg-menu__back rpg-menu__back--aim bl-interactive"
            @click="hud.mode = 'phase'"
          >
            {{ say('endPhase') }}
          </button>
          <button
            v-if="ready"
            class="rpg-menu__back rpg-menu__back--aim bl-interactive"
            @click="view.pick()"
          >
            {{ say('confirm') }}
          </button>
        </template>
      </div>
      <div v-if="hud.mode !== 'idle' && hud.mode !== 'over'" class="rpg-party rpg-party--panel">
        <dl v-if="forecast" class="rpg-forecast">
          <dt>{{ say('damage') }}</dt>
          <dd>{{ forecast.min }}–{{ forecast.max }}</dd>
          <dt>{{ say('hit') }}</dt>
          <dd>{{ forecast.hit }} %</dd>
          <dt v-if="forecast.affinity">{{ say(forecast.affinity) }}</dt>
        </dl>
        <PartyCard v-if="acting" :data="data" :unit="acting" :active="acting.side === side" />
        <p class="rpg-ground">
          <b>{{ ground.name }}</b>
          <span v-for="note in ground.notes" :key="note">{{ note }}</span>
        </p>
      </div>
    </footer>
    <div v-if="playback.banner.value" class="rpg-banner">
      <span>{{ playback.banner.value }}</span>
    </div>
    <BattleSummary
      v-if="hud.mode === 'over' && battle.result"
      :battle="battle"
      :result="battle.result"
      :side="side"
      @done="view.done()"
    />
  </div>
</template>
