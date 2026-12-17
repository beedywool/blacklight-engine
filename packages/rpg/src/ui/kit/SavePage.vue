<script setup lang="ts">
import { computed, nextTick, onMounted, shallowRef, useTemplateRef } from 'vue';
import { useGame, useI18n, useUiRuntime, type SaveSlotInfo } from '@blacklight/ui';
import { memberName, spoken, tell } from './messages';
import { useBack, useRpg } from './use-rpg';

/** The save slots. A filled one asks what to do with it, in place. */
const props = defineProps<{ mode: 'save' | 'load' }>();
const { rpg } = useRpg();
const game = useGame();
const i18n = useI18n();
const { focus } = useUiRuntime();
const slots = game.save.screenSlots();
const filled = shallowRef<SaveSlotInfo[]>([]);
const open = shallowRef('');
const busy = shallowRef(false);
const note = shallowRef('');
const list = useTemplateRef<HTMLElement>('list');

const rows = computed(() => {
  const byId = new Map(filled.value.map((s) => [s.id, s]));
  const numbered = Array.from({ length: game.save.config.slots }, (_, i) => String(i + 1));
  const others = filled.value.map((s) => s.id).filter((id) => !numbered.includes(id));
  // Automatic saves can be loaded, not written by hand.
  const ids =
    props.mode === 'load' ? [...others, ...numbered].filter((id) => byId.has(id)) : numbered;
  return ids.map((id) => ({ id, info: byId.get(id) }));
});

async function refresh() {
  try {
    filled.value = await slots.list();
  } catch (error) {
    fail(error);
  }
}
onMounted(refresh);

function fail(error: unknown) {
  note.value = tell('saveFailed', {
    error: error instanceof Error ? error.message : String(error),
  });
}
const label = (id: string) =>
  /^\d+$/.test(id) ? tell('slot', { n: Number(id) }) : id === 'auto' ? tell('automatic') : id;
const date = (ms: number) =>
  new Intl.DateTimeFormat(i18n.locale.value || undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ms);
const duration = (seconds: number) =>
  `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}`;

async function act(work: () => Promise<void>, done = '') {
  if (busy.value) return;
  busy.value = true;
  try {
    await work();
    note.value = done;
  } catch (error) {
    fail(error);
  } finally {
    busy.value = false;
  }
}

async function unfold(id: string) {
  const { value } = open;
  open.value = value === id ? '' : id;
  note.value = '';
  await nextTick();
  const next = open.value
    ? list.value?.querySelector<HTMLElement>(`[data-slot-actions="${id}"] button`)
    : list.value?.querySelector<HTMLElement>(`[data-slot="${id}"]`);
  if (next) focus.focus(next, { sound: false });
}

const save = (id: string) =>
  act(async () => {
    const { title } = rpg.store.get('place') ?? {};
    await slots.save(id, {
      ...(title && { label: spoken(title) }),
      summary: rpg.party.members
        .map((m) => `${memberName(rpg, m.id)} · ${tell('level', { level: m.level })}`)
        .join(', '),
    });
    if (open.value) await unfold(id);
    await refresh();
  }, tell('saved'));
// The map of the save is opened by the RPG itself, once the slot is read.
const load = (id: string) => act(() => slots.load(id));
const remove = (id: string) =>
  act(async () => {
    await unfold(id);
    await slots.delete(id);
    await refresh();
  });

useBack(() => {
  if (!open.value) return false;
  void unfold(open.value);
  return true;
});
</script>

<template>
  <div ref="list" class="rpgk-slots" data-bl-focus-group="wrap">
    <p class="rpgk-note" role="status">{{ note }}</p>
    <p v-if="rows.length === 0" class="rpgk-empty">{{ tell('empty') }}</p>
    <div v-for="{ id, info } in rows" :key="id" class="rpgk-slot">
      <button
        class="rpgk-row rpgk-slot__row"
        data-bl-focus
        type="button"
        :data-slot="id"
        @click="info ? unfold(id) : save(id)"
      >
        <img v-if="info?.thumbnail" class="rpgk-slot__picture" :src="info.thumbnail" alt="" />
        <span v-else class="rpgk-slot__picture" />
        <span class="rpgk-slot__text">
          <b>{{ label(id) }}{{ info?.label ? ` · ${info.label}` : '' }}</b>
          <template v-if="info">
            <small>{{ info.summary }}</small>
            <small
              >{{ date(info.savedAt)
              }}{{ info.playTime === undefined ? '' : ` · ${duration(info.playTime)}` }}</small
            >
          </template>
          <small v-else>{{ tell('empty') }}</small>
        </span>
      </button>
      <div v-if="open === id" class="rpgk-slot__actions" :data-slot-actions="id">
        <button v-if="mode === 'save'" class="rpgk-button" data-bl-focus @click="save(id)">
          {{ tell('overwrite') }}
        </button>
        <button class="rpgk-button" data-bl-focus @click="load(id)">{{ tell('load') }}</button>
        <button class="rpgk-button" data-bl-focus @click="remove(id)">{{ tell('delete') }}</button>
        <small v-if="mode === 'save'" class="rpgk-muted">{{ tell('unsaved') }}</small>
      </div>
    </div>
  </div>
</template>
