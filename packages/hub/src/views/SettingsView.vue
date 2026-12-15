<script setup lang="ts">
// Settings: where new projects go, the programs projects need, then About (the hub's version, the
// kit's, and the update check). No Appearance: the hub always wears BlackLight's look.
import { onMounted, ref } from 'vue';
import AboutCard from '@beedywool/kit/components/AboutCard.vue';
import Icon from '@beedywool/kit/components/Icon.vue';
import ShapeLoader from '@beedywool/kit/components/ShapeLoader.vue';
import { toast, toastError } from '@beedywool/kit/lib/ui';
import { hub, type HubSettings, type ToolStatus } from '@/api';
import { DOCS_URL } from '@/app';

const settings = ref<HubSettings | null>(null);
const tools = ref<ToolStatus | null>(null);
const checking = ref(false);

const TOOLS: { key: keyof ToolStatus; label: string; missing: string; url: string }[] = [
  {
    key: 'node',
    label: 'Node.js',
    missing: 'Needed to create and run projects',
    url: 'https://nodejs.org/',
  },
  {
    key: 'pnpm',
    label: 'pnpm',
    missing: 'The package manager of new projects',
    url: 'https://pnpm.io/installation',
  },
  {
    key: 'git',
    label: 'Git',
    missing: 'Optional: version control',
    url: 'https://git-scm.com/downloads',
  },
  {
    key: 'code',
    label: 'VS Code',
    missing: 'Needed by Open in VS Code',
    url: 'https://code.visualstudio.com/',
  },
];

async function checkTools() {
  checking.value = true;
  try {
    tools.value = await hub.tools();
  } catch (e) {
    toastError(e);
  } finally {
    checking.value = false;
  }
}
onMounted(async () => {
  settings.value = await hub.settings().catch(() => null);
  void checkTools();
});
async function changeFolder() {
  const dir = await hub.chooseFolder(settings.value?.projectsDir);
  if (!dir) return;
  try {
    settings.value = await hub.setSettings({ projectsDir: dir });
    toast('Saved.');
  } catch (e) {
    toastError(e);
  }
}
</script>

<template>
  <div class="page">
    <div class="page-title">
      <h1>Settings</h1>
    </div>
    <div class="cols">
      <div class="col">
        <section class="card">
          <div class="card-head">
            <Icon name="project" />
            <h2>Projects</h2>
          </div>
          <div class="row">
            <div class="grow">
              <div>New projects go to</div>
              <div class="muted small path">{{ settings?.projectsDir ?? ' ' }}</div>
            </div>
            <button type="button" class="btn btn-tonal st" @click="changeFolder">Change</button>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <Icon name="terminal" />
            <h2>Tools</h2>
            <button
              v-tip="'Check again'"
              type="button"
              class="icon-btn end"
              aria-label="Check again"
              :disabled="checking"
              @click="checkTools"
            >
              <ShapeLoader v-if="checking" small />
              <Icon v-else name="reset" />
            </button>
          </div>
          <div v-for="t in TOOLS" :key="t.key" class="row">
            <Icon
              :name="tools?.[t.key] ? 'done' : 'alert'"
              :size="20"
              :filled="!!tools?.[t.key]"
              :class="tools?.[t.key] ? 'ok' : tools ? 'warn' : 'muted'"
            />
            <div class="grow">
              <div>{{ t.label }}</div>
              <div class="muted small">{{ tools ? (tools[t.key] ?? t.missing) : ' ' }}</div>
            </div>
            <button
              v-if="tools && !tools[t.key]"
              type="button"
              class="btn btn-text"
              @click="hub.openExternal(t.url)"
            >
              Get it
            </button>
          </div>
        </section>
      </div>
      <div class="col">
        <AboutCard>
          <div class="row">
            <div class="grow">
              <div>Documentation</div>
              <div class="muted small">Guides and API of the engine</div>
            </div>
            <button type="button" class="btn btn-tonal st" @click="hub.openExternal(DOCS_URL)">
              <Icon name="docs" :size="18" /> Open
            </button>
          </div>
        </AboutCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cols {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.col {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
@media (max-width: 900px) {
  .cols {
    flex-direction: column;
    align-items: stretch;
  }
}
.end {
  margin-left: auto;
}
.path {
  overflow-wrap: anywhere;
}
.ok {
  color: var(--ok);
}
.warn {
  color: var(--warn);
}
</style>
