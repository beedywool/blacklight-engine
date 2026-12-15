<script setup lang="ts">
// Root: the kit's shell with the current page, the confirmation dialog and the snackbar. No sign-in:
// the hub works on folders of this computer.
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import AppShell from '@beedywool/kit/components/AppShell.vue';
import AppSnackbar from '@beedywool/kit/components/AppSnackbar.vue';
import ConfirmDialog from '@beedywool/kit/components/ConfirmDialog.vue';
import { pageLeft } from '@beedywool/kit/lib/pageLeave';
import { pageKey as keyOf } from '@beedywool/kit/lib/settingsTabs';
import { NAV } from './app';
import { startStore } from './store';
import { readLatest, updateAvailable } from './updates';

const route = useRoute();
const pageKey = computed(() => keyOf(route));
// A newer hub shows as a badge on Settings, where About says which and opens its release
const nav = computed(() =>
  NAV.map((n) =>
    n.to === '/settings' && updateAvailable()
      ? { ...n, badge: 1, badgeLabel: 'Update available' }
      : n,
  ),
);
onMounted(() => {
  void startStore();
  readLatest().catch(() => {});
});
</script>

<template>
  <AppShell :nav="nav">
    <RouterView v-slot="{ Component }">
      <Transition name="page" mode="out-in" @after-leave="pageLeft">
        <component :is="Component" :key="pageKey" />
      </Transition>
    </RouterView>
  </AppShell>
  <ConfirmDialog />
  <AppSnackbar />
</template>
