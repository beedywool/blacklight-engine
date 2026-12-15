<script setup lang="ts">
// New project: a folder name, where it goes, a template and the engine release it depends on. The
// Rust side copies the template with the engine's own scaffolder, then the install starts; the
// project's page shows its output. Templates from the market (when the registry was read) are listed
// after the bundled ones; `template` preselects one (the Market's New project).
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import M3Dialog from '@beedywool/kit/components/M3Dialog.vue';
import M3Select from '@beedywool/kit/components/M3Select.vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import ShapeLoader from '@beedywool/kit/components/ShapeLoader.vue';
import { appVersion } from '@beedywool/kit';
import { toast } from '@beedywool/kit/lib/ui';
import { hub, type TemplateInfo } from '@/api';
import { loadReleases, state } from '@/store';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ version?: string; template?: string }>();
const router = useRouter();

const name = ref('my-game');
const parent = ref('');
const chosen = ref('empty');
const engineVersion = ref(appVersion());
const templates = ref<TemplateInfo[]>([]);
const busy = ref(false);
const error = ref('');

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const nameError = computed(() =>
  name.value && !NAME.test(name.value) ? 'Letters, digits, dots, dashes or underscores' : '',
);
const versions = computed(() => {
  const list = (state.releases ?? []).map((r) => ({
    value: r.version,
    label: r.version,
    hint: r.prerelease ? 'Prerelease' : r.version === appVersion() ? 'This hub' : undefined,
  }));
  if (!list.some((o) => o.value === engineVersion.value))
    list.unshift({ value: engineVersion.value, label: engineVersion.value, hint: 'This hub' });
  return list;
});

const templateOptions = computed(() => [
  ...templates.value.map((t) => ({ value: t.name, label: t.label, hint: t.hint })),
  ...(state.registry ?? [])
    .filter((m) => m.kind === 'template' && !templates.value.some((t) => t.name === m.name))
    .map((m) => ({
      value: m.name,
      label: m.name,
      hint: `${m.tier === 'community' ? 'Market, not reviewed' : 'Market'}: ${m.description}`,
    })),
]);
const chosenItem = computed(() =>
  templates.value.some((t) => t.name === chosen.value)
    ? undefined
    : state.registry?.find((m) => m.name === chosen.value && m.kind === 'template'),
);

watch(open, async (shown) => {
  if (!shown) return;
  error.value = '';
  name.value = 'my-game';
  chosen.value = props.template ?? 'empty';
  engineVersion.value = props.version ?? appVersion();
  const [list, settings] = await Promise.all([hub.templates(), hub.settings()]);
  templates.value = list;
  parent.value = settings.projectsDir;
  if (!state.releases) void loadReleases();
});

async function browse() {
  const dir = await hub.chooseFolder(parent.value);
  if (dir) parent.value = dir;
}

async function create() {
  if (busy.value || nameError.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { project } = await hub.createProject({
      name: name.value.trim(),
      parent: parent.value,
      template: chosen.value,
      engineVersion: engineVersion.value,
      // The warning above the button is the question create-blacklight would ask.
      confirmed: chosenItem.value?.tier === 'community',
    });
    (state.projects ??= []).unshift(project);
    open.value = false;
    toast(`${project.name} created: installing.`);
    void router.push(`/projects/${project.id}`);
  } catch (e) {
    error.value = String(e instanceof Error ? e.message : e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <M3Dialog v-model="open" title="New project">
    <form id="new-project" class="form" @submit.prevent="create">
      <label class="tf" :class="{ bad: nameError }">
        <span class="lbl">{{ nameError || 'Folder name' }}</span>
        <input v-model="name" autocomplete="off" spellcheck="false" maxlength="64" required />
      </label>
      <div class="where">
        <label class="tf grow">
          <span class="lbl">Location</span>
          <input v-model="parent" spellcheck="false" required />
        </label>
        <button
          v-tip="'Choose a folder'"
          type="button"
          class="icon-btn"
          aria-label="Choose a folder"
          @click="browse"
        >
          <Icon name="folderOpen" />
        </button>
      </div>
      <M3Select
        v-model="chosen"
        label="Template"
        :options="templateOptions"
        :searchable="templateOptions.length > 8"
      />
      <div v-if="chosenItem?.tier === 'community'" class="warn">
        <Icon name="alert" :size="20" />
        <p class="small">
          Not reviewed: {{ chosenItem.name }} is listed automatically. Read its source before you
          use it.
        </p>
      </div>
      <M3Select v-model="engineVersion" label="Engine version" :options="versions" searchable />
      <p v-if="error" class="small err" role="alert">{{ error }}</p>
    </form>
    <template #actions>
      <button type="button" class="btn btn-text st" @click="open = false">Cancel</button>
      <button
        type="submit"
        form="new-project"
        class="btn btn-filled st"
        :disabled="busy || !!nameError"
      >
        <ShapeLoader v-if="busy" small />
        Create
      </button>
    </template>
  </M3Dialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.where {
  display: flex;
  align-items: center;
  gap: 8px;
}
.warn {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--tc);
  color: var(--on-tc);
}
.warn p {
  margin: 0;
}
.err {
  margin: 0;
  color: var(--error);
}
</style>
