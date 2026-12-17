import {
  DropItem,
  defineModule,
  t,
  type ModuleContext,
  type Replay,
  type Schema,
} from '@blacklight/core';
import {
  DEFAULT_CONSENT_TEXTS,
  DEFAULT_REPLAY_TEXTS,
  consentDialog,
  type ConsentTexts,
} from './consent';
import {
  TELEMETRY_VERSION,
  envelope,
  eventId,
  exceptionOf,
  parseDsn,
  type Attachment,
  type Dsn,
  type Level,
  type SentryEvent,
} from './sentry';

export {
  DEFAULT_CONSENT_TEXTS,
  DEFAULT_REPLAY_TEXTS,
  consentDialog,
  type ConsentTexts,
} from './consent';
export {
  TELEMETRY_VERSION,
  parseDsn,
  parseStack,
  scrubFilename,
  type Dsn,
  type Frame,
  type Level,
  type SentryEvent,
} from './sentry';

/** Options of the `telemetry` module in `game.config.ts`, with their defaults applied. */
export interface TelemetryConfig {
  /** Sentry DSN from the project settings of Sentry or GlitchTip; without it nothing is recorded. */
  dsn: string | undefined;
  /** `environment` of events. Unset: `development` in `blacklight dev`, `production` otherwise. */
  environment: string | undefined;
  /** `release` of events. Unset: `<game id>@<game version>`. */
  release: string | undefined;
  /** Share of events sent, 0 to 1 (crashes and usage events alike). @defaultValue `1` */
  sampleRate: number;
  /** Report uncaught errors and unhandled promise rejections. @defaultValue `true` */
  crashes: boolean;
  /** Send usage events from `track()`. @defaultValue `true` */
  events: boolean;
  /**
   * Breadcrumbs (scene changes, `breadcrumb()`) kept and attached to each event, 0 to 100.
   * @defaultValue `20`
   */
  maxBreadcrumbs: number;
  /** Texts of the consent question. @defaultValue {@link DEFAULT_CONSENT_TEXTS} */
  consent: ConsentTexts;
  /** Texts of the question asked by `reportBug`. @defaultValue {@link DEFAULT_REPLAY_TEXTS} */
  replayConsent: ConsentTexts;
}

/**
 * What `game.config.ts` may write under `modules.telemetry`: every option is optional, and so is
 * each consent text.
 */
export type TelemetryConfigInput = Partial<Omit<TelemetryConfig, 'consent' | 'replayConsent'>> & {
  /** Texts of the consent question; missing ones keep the English defaults. */
  consent?: Partial<ConsentTexts>;
  /** Texts of the question asked before a replay is attached to a bug report. */
  replayConsent?: Partial<ConsentTexts>;
};

const texts = (defaults: ConsentTexts) =>
  t
    .object({
      title: t.string().default(defaults.title),
      message: t.string().default(defaults.message),
      allow: t.string().default(defaults.allow),
      deny: t.string().default(defaults.deny),
    })
    .default({ ...defaults });

const config: Schema<TelemetryConfig, TelemetryConfigInput> = t.object({
  dsn: t.string({ url: true }).optional(),
  environment: t.string({ min: 1 }).optional(),
  release: t.string({ min: 1 }).optional(),
  sampleRate: t.number({ min: 0, max: 1 }).default(1),
  crashes: t.boolean().default(true),
  events: t.boolean().default(true),
  maxBreadcrumbs: t.number({ integer: true, min: 0, max: 100 }).default(20),
  consent: texts(DEFAULT_CONSENT_TEXTS),
  replayConsent: texts(DEFAULT_REPLAY_TEXTS),
});

/** The player's answer: nothing is recorded until it is `granted`. */
export type Consent = 'unknown' | 'granted' | 'denied';

/** Extra values attached to an event. */
export type Extra = Record<string, string | number | boolean>;

/** Options of `askConsent`. */
export interface AskConsentOptions {
  /** Shows your own consent screen and resolves with the player's choice. */
  ask?: (texts: ConsentTexts) => Promise<boolean>;
  /** Asks again even if the player already answered (a settings screen). */
  force?: boolean;
}

/** Options of `reportBug`. */
export interface ReportBugOptions {
  /** A recording of the run (`recorder.finish()`); the player is asked before it is attached. */
  replay?: Replay;
  /** Shows your own question about the replay and resolves with the player's choice. */
  ask?: (texts: ConsentTexts) => Promise<boolean>;
  /** Values attached to the report. */
  extra?: Extra;
}

/** What `reportBug` sent. */
export interface BugReport {
  /** Event id, to give to the player as a reference. */
  id: string;
  /**
   * `'attached'`; `'refused'` by the player; `'too-large'` (over 1 MB of JSON); `'none'` when the
   * call had no replay.
   */
  replay: 'attached' | 'refused' | 'too-large' | 'none';
}

/** Attachments wait in the device's storage while offline. */
const MAX_REPLAY_LENGTH = 1_000_000;

interface Queued {
  url: string;
  body: string;
}

const RUNTIME: Record<string, string> = {
  web: 'browser',
  desktop: 'electron',
  android: 'webview',
  ios: 'webview',
};

/**
 * API of the `telemetry` module: `game.modules.telemetry`. Nothing is recorded or sent until the
 * player grants consent; calls before that do nothing and resolve with `undefined`.
 */
export interface Telemetry {
  /** The player's answer so far. */
  readonly consent: Consent;
  /** Events stored on the device and not delivered yet. */
  readonly pending: number;
  /**
   * Records the player's answer. Refusing also deletes the events waiting to be sent.
   */
  setConsent(granted: boolean): Promise<void>;
  /**
   * Asks the player once, then remembers the answer: with your `ask` screen, else the UI
   * layer's confirm dialog, else a minimal built-in dialog. Resolves with `true` when granted.
   *
   * @throws Error when there is no way to show a question (no UI, no DOM): pass `ask`.
   */
  askConsent(options?: AskConsentOptions): Promise<boolean>;
  /**
   * Reports an error (with its scrubbed stack trace). Returns the event id, or `undefined` when
   * nothing was sent (no consent, no DSN, sampled out).
   */
  captureException(error: unknown, extra?: Extra): Promise<string | undefined>;
  /** Reports a message (`info` unless `level` says otherwise); returns the event id or `undefined`. */
  captureMessage(message: string, level?: Level): Promise<string | undefined>;
  /**
   * Sends a report the player wrote. With a `replay`, the player is asked each time whether to
   * attach it; the report goes without it when they refuse. Returns `undefined` when nothing was
   * sent (no consent to telemetry, no DSN).
   */
  reportBug(message: string, options?: ReportBugOptions): Promise<BugReport | undefined>;
  /** Records a usage event (`level-complete`, `settings-opened`…) when `events` is on. */
  track(name: string, data?: Extra): Promise<string | undefined>;
  /** Adds a step to the trail attached to the next events (kept in memory only). */
  breadcrumb(message: string, data?: Extra): void;
  /** Sends the stored events now. */
  flush(): Promise<void>;
}

function createTelemetry(context: ModuleContext<TelemetryConfig>) {
  const { config, game, platform, storage, log } = context;
  let dsn: Dsn | undefined;
  if (config.dsn) dsn = parseDsn(config.dsn);
  else if (context.dev) log.info('no `dsn` set: telemetry records nothing.');
  let consent: Consent = 'unknown';
  const breadcrumbs: NonNullable<SentryEvent['breadcrumbs']> = [];
  const release = config.release ?? `${game.config.id}@${game.config.version}`;
  const environment = config.environment ?? (context.dev ? 'development' : 'production');

  const queue = context.network.queue<Queued>('events', async ({ url, body }) => {
    const response = await fetch(url, {
      method: 'POST',
      // text/plain keeps the request "simple" (no CORS preflight), like the Sentry browser SDK.
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body,
    });
    if (response.ok) return;
    const retry = response.status === 408 || response.status === 429 || response.status >= 500;
    if (!retry)
      throw new DropItem(`the telemetry backend refused an event (HTTP ${response.status})`);
    throw new Error(`the telemetry backend answered HTTP ${response.status}; retrying later`);
  });

  const active = () => consent === 'granted' && dsn !== undefined;

  const send = async (event: Omit<SentryEvent, keyof Base>): Promise<string | undefined> => {
    if (!active() || Math.random() >= config.sampleRate) return undefined;
    return push(event);
  };

  const push = async (
    event: Omit<SentryEvent, keyof Base>,
    attachments: Attachment[] = [],
  ): Promise<string> => {
    const full: SentryEvent = { ...base(), ...event };
    await queue.push({ url: dsn!.envelopeUrl, body: envelope(dsn!, full, attachments) });
    return full.event_id;
  };

  /** Asks a yes/no question in the first way available. */
  const question = async (
    texts: ConsentTexts,
    ask: ((texts: ConsentTexts) => Promise<boolean>) | undefined,
    caller: string,
  ): Promise<boolean> => {
    if (ask) return ask(texts);
    if (game.ui && game.scene)
      return game.ui.forScene(game.scene).confirm({
        title: texts.title,
        message: texts.message,
        confirm: texts.allow,
        cancel: texts.deny,
      });
    if (game.mount && typeof document !== 'undefined') return consentDialog(game.mount, texts);
    throw new Error(`telemetry.${caller}() has no screen to ask on: pass { ask } to show yours.`);
  };

  type Base = Pick<
    SentryEvent,
    | 'event_id'
    | 'timestamp'
    | 'platform'
    | 'release'
    | 'environment'
    | 'tags'
    | 'contexts'
    | 'sdk'
    | 'breadcrumbs'
  >;
  // Only what describes the build and the platform: no user, device name, IP or page URL.
  const base = (): Base => ({
    event_id: eventId(),
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    release,
    environment,
    tags: { platform: platform.name, ...(platform.steam ? { steam: 'true' } : {}) },
    contexts: {
      app: { app_identifier: game.config.id, app_version: game.config.version },
      runtime: { name: RUNTIME[platform.name] ?? 'browser' },
    },
    ...(breadcrumbs.length > 0 ? { breadcrumbs: [...breadcrumbs] } : {}),
    sdk: {
      name: 'blacklight.telemetry',
      version: TELEMETRY_VERSION,
      settings: { infer_ip: 'never' },
    },
  });

  const api: Telemetry = {
    /** The player's answer so far. */
    get consent(): Consent {
      return consent;
    },
    /** Events stored on the device and not delivered yet. */
    get pending(): number {
      return queue.size;
    },
    /**
     * Records the player's answer. Refusing also deletes the events waiting to be sent.
     */
    async setConsent(granted: boolean): Promise<void> {
      consent = granted ? 'granted' : 'denied';
      await storage.set('consent', consent);
      if (!granted) {
        breadcrumbs.length = 0;
        await queue.clear();
      }
    },
    /**
     * Asks the player once, then remembers the answer: with your `ask` screen, else the UI
     * layer's confirm dialog, else a minimal built-in dialog. Resolves with `true` when granted.
     *
     * @throws Error when there is no way to show a question (no UI, no DOM): pass `ask`.
     */
    async askConsent(options: AskConsentOptions = {}): Promise<boolean> {
      if (consent !== 'unknown' && !options.force) return consent === 'granted';
      const granted = await question(config.consent, options.ask, 'askConsent');
      await api.setConsent(granted);
      return granted;
    },
    /**
     * Reports an error (with its scrubbed stack trace). Returns the event id, or `undefined` when
     * nothing was sent (no consent, no DSN, sampled out).
     */
    captureException(error: unknown, extra?: Extra): Promise<string | undefined> {
      return send({
        level: 'error',
        logger: 'telemetry',
        exception: exceptionOf(error),
        ...(extra ? { extra } : {}),
      });
    },
    /** Reports a message. */
    captureMessage(message: string, level: Level = 'info'): Promise<string | undefined> {
      return send({ level, logger: 'telemetry', message });
    },
    /** Sends a report the player wrote, with a replay when they agree to it. */
    async reportBug(message: string, options: ReportBugOptions = {}) {
      if (!active()) return undefined;
      const attachments: Attachment[] = [];
      let replay: BugReport['replay'] = 'none';
      if (options.replay) {
        const text = JSON.stringify(options.replay);
        if (text.length > MAX_REPLAY_LENGTH) replay = 'too-large';
        else if (await question(config.replayConsent, options.ask, 'reportBug')) {
          replay = 'attached';
          attachments.push({ filename: 'replay.json', type: 'application/json', text });
        } else replay = 'refused';
      }
      // The player may have withdrawn the consent while the question was open.
      if (!active()) return undefined;
      const { extra } = options;
      const id = await push(
        { level: 'info', logger: 'telemetry.bug', message, ...(extra ? { extra } : {}) },
        attachments,
      );
      return { id, replay };
    },
    /** Records a usage event (`level-complete`, `settings-opened`…) when `events` is on. */
    track(name: string, data?: Extra): Promise<string | undefined> {
      if (!config.events) return Promise.resolve(undefined);
      return send({
        level: 'info',
        logger: 'telemetry.event',
        message: name,
        ...(data ? { extra: data } : {}),
      });
    },
    /** Adds a step to the trail attached to the next events (kept in memory only). */
    breadcrumb(message: string, data?: Extra): void {
      if (!active() || config.maxBreadcrumbs === 0) return;
      breadcrumbs.push({
        timestamp: Date.now() / 1000,
        message,
        category: 'game',
        ...(data ? { data } : {}),
      });
      if (breadcrumbs.length > config.maxBreadcrumbs) breadcrumbs.shift();
    },
    /** Sends the stored events now. */
    flush(): Promise<void> {
      return queue.flush();
    },
  };

  const cleanup: (() => void)[] = [];
  const off = game.events?.on('scene', ({ name }) => api.breadcrumb(`scene ${name}`));
  if (off) cleanup.push(off);
  if (config.crashes && typeof globalThis.addEventListener === 'function') {
    const onError = (event: ErrorEvent) => void api.captureException(event.error ?? event.message);
    const onRejection = (event: PromiseRejectionEvent) => void api.captureException(event.reason);
    globalThis.addEventListener('error', onError);
    globalThis.addEventListener('unhandledrejection', onRejection);
    cleanup.push(() => {
      globalThis.removeEventListener('error', onError);
      globalThis.removeEventListener('unhandledrejection', onRejection);
    });
  }

  return {
    api,
    async restore() {
      const stored = await storage.get<Consent>('consent');
      if (stored === 'granted' || stored === 'denied') consent = stored;
    },
    dispose() {
      for (const remove of cleanup) remove();
    },
  };
}

/**
 * Opt-in crash reports and usage events (SVC-04), sent with the Sentry envelope protocol to
 * Sentry or a self-hosted backend (GlitchTip, Sentry self-hosted). Nothing is recorded before the
 * player agrees; events carry no user, IP, device name or file path from the player's machine,
 * and wait on the device while offline.
 *
 * @example
 * ```ts
 * // game.config.ts
 * modules: { telemetry: { dsn: 'https://abc123@glitchtip.example.com/3' } }
 *
 * // title scene
 * const telemetry = this.game.modules.telemetry;
 * await telemetry.askConsent(); // once; the answer is remembered
 * telemetry.track('title-shown');
 * ```
 */
export const telemetry = defineModule({
  name: 'telemetry',
  version: TELEMETRY_VERSION,
  config,
  async setup(context) {
    const instance = createTelemetry(context);
    await instance.restore();
    context.onDispose(() => instance.dispose());
    return instance.api;
  },
});
