<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue';
import { t, Tabs, useUiRuntime, type NavigateDetail } from '@blacklight/ui';
import type { TradeRefusal } from '../../inventory/shop';
import type { ShopName } from '../../model/index';
import { descriptionOf } from '../battle/messages';
import { itemName, memberName, money, statName, statsIn, tell } from './messages';
import Panel from './Panel.vue';
import { useBack, useRpg } from './use-rpg';

/** A shop: buy and sell, with how many, and what equipment would change for each member. */
const props = defineProps<{
  /** Its name in the config. */
  shop: ShopName;
}>();
const { rpg, read } = useRpg();
const { focus } = useUiRuntime();
const shop = rpg.shop(props.shop);
const buys = shop.definition.buys !== false;
const tab = shallowRef(0);
const focused = shallowRef('');
/** Item whose quantity is asked. */
const open = shallowRef('');
const count = shallowRef(1);
const note = shallowRef('');
const list = useTemplateRef<HTMLElement>('list');

interface Row {
  item: string;
  price: number;
  hint: string;
  max: number;
  refusal: TradeRefusal | undefined;
}
const shelf = read<Row[]>(() =>
  tab.value === 0
    ? shop.shelf().map(({ item, price, stock }) => ({
        item,
        price,
        hint:
          stock === Infinity ? '' : stock > 0 ? tell('left', { count: stock }) : tell('soldOut'),
        max: shop.affordable(item),
        refusal:
          stock === 0
            ? 'sold-out'
            : rpg.money < price
              ? 'money'
              : rpg.bag.room(item) === 0
                ? 'bag-full'
                : undefined,
      }))
    : rpg.bag
        .entries()
        .filter(({ item }) => shop.offerFor(item) > 0)
        .map(({ item, count: held }) => ({
          item,
          price: shop.offerFor(item),
          hint: tell('count', { count: held }),
          max: held,
          refusal: undefined,
        })),
);
const shown = computed(
  () => shelf.value.find((r) => r.item === (open.value || focused.value)) ?? shelf.value[0],
);
const owned = read(() => (shown.value ? rpg.bag.count(shown.value.item) : 0));
/** For equipment: what it changes for those who can wear it. */
const changes = read(() => {
  const item = shown.value?.item;
  if (!item || !rpg.data.items[item]?.equip) return [];
  return rpg.party.members
    .filter((m) => rpg.party.canEquip(m.id, item))
    .map((m) => {
      const now = rpg.party.stats(m.id);
      const then = rpg.party.preview(m.id, { item });
      return {
        id: m.id,
        stats: statsIn(now, then)
          .map((stat) => ({ stat, by: (then[stat] ?? 0) - (now[stat] ?? 0) }))
          .filter(({ by }) => by !== 0),
      };
    });
});
const verb = computed(() => tell(tab.value === 0 ? 'buy' : 'sell'));
const REFUSALS: Record<TradeRefusal, () => string> = {
  'sold-out': () => tell('soldOut'),
  money: () => tell('noMoney'),
  'bag-full': () => tell('bagFull'),
  'not-for-sale': () => tell('soldOut'),
  none: () => '',
};

async function refocus(selector: string) {
  await nextTick();
  const wanted =
    list.value?.querySelector<HTMLElement>(selector) ?? focus.focusables(list.value)[0];
  focus.focus(wanted ?? null, { sound: false });
}
watch(tab, () => {
  open.value = '';
  note.value = '';
  void refocus('[data-item]');
});

function pick(row: Row) {
  focused.value = row.item;
  if (row.refusal) {
    note.value = REFUSALS[row.refusal]();
    return;
  }
  note.value = '';
  open.value = row.item;
  count.value = 1;
  void refocus('[data-deal]');
}
function change(by: number) {
  count.value = Math.max(1, Math.min(shown.value?.max ?? 1, count.value + by));
}
// Left and right change the number by one, up and down by ten, as the d-pad does in such menus.
function navigate(event: Event) {
  const { direction } = (event as CustomEvent<NavigateDetail>).detail;
  const by = { left: -1, right: 1, up: 10, down: -10 }[direction as string];
  if (!by) return;
  event.preventDefault();
  change(by);
}
function close() {
  const { value } = open;
  open.value = '';
  void refocus(`[data-item="${value}"]`);
}
function deal() {
  const result =
    tab.value === 0 ? shop.buy(open.value, count.value) : shop.sell(open.value, count.value);
  note.value = result.done ? tell(tab.value === 0 ? 'bought' : 'sold') : REFUSALS[result.reason]();
  close();
}
useBack(() => {
  if (!open.value) return false;
  close();
  return true;
});
</script>

<template>
  <Panel :title="t(`rpg.shops.${shop.name}.name`, {}, shop.definition.name ?? shop.name)" purse>
    <div class="rpgk-page rpgk-column">
      <Tabs v-if="buys" v-model="tab" :tabs="[tell('buy'), tell('sell')]" />
      <div class="rpgk-split">
        <p v-if="shelf.length === 0" class="rpgk-empty">
          {{ tell(tab === 0 ? 'nothingForSale' : 'nothingToSell') }}
        </p>
        <div v-else ref="list" class="rpgk-list" data-bl-focus-group="wrap y">
          <template v-for="row in shelf" :key="row.item">
            <button
              class="rpgk-row"
              :class="{ 'rpgk-row--off': row.refusal, 'rpgk-row--on': open === row.item }"
              data-bl-focus
              type="button"
              :data-item="row.item"
              @focus="focused = row.item"
              @click="pick(row)"
            >
              <span
                >{{ itemName(rpg, row.item) }} <small v-if="row.hint">{{ row.hint }}</small></span
              >
              <span>{{ money(row.price) }}</span>
            </button>
            <div v-if="open === row.item" class="rpgk-deal">
              <button
                type="button"
                class="rpgk-deal__step"
                :aria-label="tell('less')"
                @click="change(-1)"
              >
                −
              </button>
              <button
                class="rpgk-button"
                data-bl-focus
                data-deal
                type="button"
                @bl-navigate="navigate"
                @click="deal"
              >
                <b>{{ tell('count', { count }) }}</b>
                {{ tell('total', { verb, amount: money(row.price * count) }) }}
              </button>
              <button
                type="button"
                class="rpgk-deal__step"
                :aria-label="tell('more')"
                @click="change(1)"
              >
                +
              </button>
            </div>
          </template>
        </div>
        <section v-if="shown" class="rpgk-detail">
          <h3>{{ itemName(rpg, shown.item) }}</h3>
          <p>{{ descriptionOf(rpg.data, 'items', shown.item) }}</p>
          <p class="rpgk-muted">{{ tell('owned', { count: owned }) }}</p>
          <ul v-if="changes.length > 0" class="rpgk-changes">
            <li v-for="{ id, stats } in changes" :key="id">
              <b>{{ memberName(rpg, id) }}</b>
              <span
                v-for="{ stat, by } in stats"
                :key="stat"
                :class="by > 0 ? 'rpgk-up' : 'rpgk-down'"
                >{{ statName(stat) }} {{ by > 0 ? '+' : '−' }}{{ Math.abs(by) }}</span
              >
              <span v-if="stats.length === 0" class="rpgk-muted">=</span>
            </li>
          </ul>
          <p class="rpgk-note" role="status">{{ note }}</p>
        </section>
      </div>
    </div>
  </Panel>
</template>
