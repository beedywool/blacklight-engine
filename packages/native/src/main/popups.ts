// Sign-in popups (`security.popups`): a website inside the game, or the game itself, opens the
// sign-in page of a listed site in a small window and gets its answer with `postMessage`. Every
// other address opens in the player's browser, as it always did.
import type { BrowserWindow, BrowserWindowConstructorOptions, WebContents } from 'electron';

/** Origin of `url` when the game lists it, `undefined` otherwise. */
export function popupOrigin(url: string, allowed: readonly string[]): string | undefined {
  let origin: string;
  try {
    const parsed = new URL(url);
    // `https://user@site` shows a name in front of the host: nothing legitimate opens that.
    if (parsed.username || parsed.password) return undefined;
    origin = parsed.origin;
  } catch {
    return undefined;
  }
  return allowed.some((site) => new URL(site).origin === origin) ? origin : undefined;
}

/**
 * Window of a popup: a bare web page. No preload script, so no bridge to the computer; native
 * calls also check that they come from the game's own window.
 */
export function popupWindow(
  parent: BrowserWindow,
  devTools: boolean,
): BrowserWindowConstructorOptions {
  return {
    parent,
    width: 520,
    height: 680,
    minWidth: 320,
    minHeight: 320,
    title: '',
    show: true,
    frame: true,
    fullscreen: false,
    fullscreenable: false,
    kiosk: false,
    alwaysOnTop: false,
    transparent: false,
    skipTaskbar: false,
    closable: true,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      // Named, so that it cannot come from the game's window.
      preload: undefined as unknown as string,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      devTools,
    },
  };
}

/** Lets the pages of `win` open popups on the listed sites, one at a time. */
export function allowPopups(
  win: BrowserWindow,
  options: {
    /** Sites from `security.popups`. */
    allowed: readonly string[];
    devTools: boolean;
    /** Opens an address in the player's browser. */
    openExternal: (url: string) => void;
  },
): { /** Whether a page is a popup's. */ isPopup: (contents: WebContents | null) => boolean } {
  const { allowed, devTools } = options;
  let popup: BrowserWindow | undefined;
  const external = (url: string) => {
    if (/^https?:/.test(url)) options.openExternal(url);
    return { action: 'deny' as const };
  };

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!popupOrigin(url, allowed)) return external(url);
    // One at a time: a page cannot cover the game with windows.
    if (popup && !popup.isDestroyed()) popup.destroy();
    return { action: 'allow', overrideBrowserWindowOptions: popupWindow(win, devTools) };
  });
  win.webContents.on('did-create-window', (child, { url }) => {
    popup = child;
    child.removeMenu();
    // There is no address bar: the title says which site asks for a password, not the page.
    const name = (address: string) => {
      try {
        child.setTitle(new URL(address).host);
      } catch {
        // `about:blank` while it opens.
      }
    };
    name(url);
    child.on('page-title-updated', (event) => event.preventDefault());
    child.webContents.on('did-navigate', (_event, address) => name(address));
    const stay = (event: { preventDefault(): void }, address: string) => {
      if (popupOrigin(address, allowed)) return;
      event.preventDefault();
      console.warn(
        `[blacklight] the popup was kept from going to ${originOf(address)}. If the sign-in needs that site, add it to \`security.popups\` in game.config.ts.`,
      );
    };
    child.webContents.on('will-navigate', (event) => stay(event, event.url));
    child.webContents.on('will-redirect', (event) => {
      if (event.isMainFrame) stay(event, event.url);
    });
    // Help and privacy links.
    child.webContents.setWindowOpenHandler(({ url: address }) => external(address));
    child.on('closed', () => {
      if (popup === child) popup = undefined;
    });
  });
  return {
    isPopup: (contents) =>
      !!popup && !popup.isDestroyed() && !!contents && contents === popup.webContents,
  };
}

/** The site of an address, for a message: the rest may hold a sign-in code. */
function originOf(url: string): string {
  try {
    const { origin, protocol } = new URL(url);
    return origin === 'null' ? protocol : origin;
  } catch {
    return 'an invalid address';
  }
}
