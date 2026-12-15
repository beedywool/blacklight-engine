<script setup lang="ts">
import PluginIcon from '@/components/PluginIcon.vue';
// Plugins: the module registry, searchable. Add puts a plugin in one of your projects (the project's
// `blacklight add`, which installs it and lists it in game.config.ts).
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import Icon from '@beedywool/kit/components/Icon.vue';
import LoadSwap from '@beedywool/kit/components/LoadSwap.vue';
import M3Dialog from '@beedywool/kit/components/M3Dialog.vue';
import M3Select from '@beedywool/kit/components/M3Select.vue';
import SkeletonBlock from '@beedywool/kit/components/SkeletonBlock.vue';
import { hub, type RegistryModule } from '@/api';
import { loadRegistry, run, state } from '@/store';

const router = useRouter();
const query = ref('');
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return (state.registry ?? []).filter(
    (m) =>
      !q || m.name.includes(q) || m.description.toLowerCase().includes(q) || m.package.includes(q),
  );
});
onMounted(() => void loadRegistry());

const adding = ref<RegistryModule | null>(null);
const dialogOpen = computed({
  get: () => adding.value !== null,
  set: (v) => {
    if (!v) adding.value = null;
  },
});
const projectId = ref('');
const projectOptions = computed(() =>
  (state.projects ?? [])
    .filter((p) => !p.missing)
    .map((p) => {
      const has = p.plugins.some((x) => x.name === adding.value?.name);
      return {
        value: p.id,
        label: p.name,
        hint: has ? 'Already has it' : !p.installed ? 'Install it first' : undefined,
        disabled: has || !p.installed,
      };
    }),
);
function startAdd(m: RegistryModule) {
  adding.value = m;
  projectId.value = projectOptions.value.find((o) => !o.disabled)?.value ?? '';
}
async function confirmAdd() {
  const m = adding.value;
  if (!m || !projectId.value) return;
  const task = await run(projectId.value, 'add', m.name);
  adding.value = null;
  if (task) void router.push(`/projects/${projectId.value}/plugins`);
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <h1>Plugins</h1>
      <span v-if="state.registry" class="muted">{{ state.registry.length }} in the registry</span>
    </div>
    <label class="field">
      <Icon name="search" />
      <input
        v-model="query"
        type="search"
        placeholder="Search plugins"
        aria-label="Search plugins"
      />
    </label>
    <LoadSwap :ready="state.registry !== null">
      <template #skeleton>
        <div class="card-grid">
          <div v-for="n in 6" :key="n" class="card"><SkeletonBlock kind="lines" :count="3" /></div>
        </div>
      </template>
      <section v-if="!shown.length" class="card empty">
        <h2>{{ query ? 'No match' : 'No plugins' }}</h2>
        <p class="muted">{{ query ? 'Try another word.' : 'The registry could not be read.' }}</p>
      </section>
      <TransitionGroup v-else tag="div" name="list" class="card-grid">
        <article v-for="m in shown" :key="m.name" class="card plugin">
          <div class="card-head">
            <PluginIcon :src="m.icon" />
            <h2 class="ellipsis">{{ m.name }}</h2>
            <Icon
              v-if="m.official"
              v-tip="'Maintained with the engine'"
              name="verified"
              :size="20"
              filled
              aria-label="Official"
            />
          </div>
          <p class="muted small desc">{{ m.description || m.package }}</p>
          <div class="chips">
            <span class="chip chip-outline">{{ m.version }}</span>
            <span v-for="p in m.platforms" :key="p" class="chip chip-outline">{{ p }}</span>
          </div>
          <div class="btns">
            <button
              type="button"
              class="btn btn-tonal"
              :disabled="!state.projects?.length"
              @click="startAdd(m)"
            >
              <Icon name="plus" :size="18" /> Add to a project
            </button>
            <button
              v-if="m.repository?.startsWith('https://')"
              type="button"
              class="btn btn-text"
              @click="hub.openExternal(m.repository!)"
            >
              <Icon name="external" :size="18" /> Source
            </button>
          </div>
        </article>
      </TransitionGroup>
    </LoadSwap>
    <M3Dialog v-model="dialogOpen" :title="`Add ${adding?.name ?? ''}`">
      <div class="form">
        <p v-if="adding?.permissions.length" class="muted small">
          May use: {{ adding.permissions.join(', ') }}.
        </p>
        <M3Select
          v-model="projectId"
          label="Project"
          placeholder="Choose a project"
          :options="projectOptions"
        />
      </div>
      <template #actions>
        <button type="button" class="btn btn-text st" @click="adding = null">Cancel</button>
        <button type="button" class="btn btn-filled st" :disabled="!projectId" @click="confirmAdd">
          Add
        </button>
      </template>
    </M3Dialog>
  </div>
</template>

<style scoped>
.plugin {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.plugin .card-head {
  margin: 0;
  gap: 14px;
}
.desc {
  margin: 0;
}
.chips,
.btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.form p {
  margin: 0;
}
</style>
