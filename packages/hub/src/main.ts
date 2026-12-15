import { createApp } from 'vue';
import { kit, githubReleaseUpdater, setKitText, appVersion } from '@beedywool/kit';
import '@beedywool/kit/styles.css';
import './styles.css';
import App from './App.vue';
import { router } from './router';
import { APP, MARK, REPOSITORY, THEME } from './app';
import { ICONS } from './icons';
import { hub } from './api';
import { releasesFetch } from './updates';

// The kit's install: BlackLight's theme first, then tooltips and tab titles. No PWA (Tauri serves
// the files), no sign-in, no Appearance. Updates: About checks the engine's GitHub releases through
// the Rust side (the window's CSP reaches no outside address) and opens the release page: the hub
// never installs anything by itself.
setKitText({ aboutInstall: 'Download' });
// In a plain browser during development (no Tauri around the page): a pretend Rust side
if (
  import.meta.env.DEV &&
  !('__TAURI_INTERNALS__' in window && 'invoke' in (window.__TAURI_INTERNALS__ as object))
)
  await import('./mock/backend');
createApp(App)
  .use(router)
  .use(kit, {
    app: APP,
    mark: MARK,
    icons: ICONS,
    router,
    theme: THEME,
    pwa: false,
    settings: { appCard: false, auth: false, seed: false },
    updates: githubReleaseUpdater({
      repo: REPOSITORY,
      current: appVersion(),
      open: (url) => hub.openExternal(url),
      fetch: releasesFetch,
    }),
  })
  .mount('#app');
