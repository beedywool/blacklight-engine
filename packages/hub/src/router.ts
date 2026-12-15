import { createRouter, createWebHashHistory } from 'vue-router';
import { afterPageLeave } from '@beedywool/kit/lib/pageLeave';
import { pageKey } from '@beedywool/kit/lib/settingsTabs';
import ProjectsView from './views/ProjectsView.vue';

// Hash history: Tauri serves index.html for the app's own address only.
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'projects', component: ProjectsView },
    {
      path: '/projects/:id/:tab?',
      name: 'project',
      component: () => import('./views/ProjectView.vue'),
      meta: { title: 'Project', tabs: true },
    },
    {
      path: '/market/:tab?',
      name: 'market',
      component: () => import('./views/MarketView.vue'),
      meta: { title: 'Market', tabs: true },
    },
    // The page was called Plugins before the market had asset packs, objects and templates
    { path: '/plugins', redirect: '/market' },
    {
      path: '/versions',
      name: 'versions',
      component: () => import('./views/VersionsView.vue'),
      meta: { title: 'Versions' },
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('./views/SettingsView.vue'),
      meta: { title: 'Settings' },
    },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
  // A new page scrolls once the old one has faded out; another tab of the same page keeps it
  scrollBehavior: (to, from, saved) =>
    pageKey(to) === pageKey(from) ? undefined : afterPageLeave().then(() => saved ?? { top: 0 }),
});
