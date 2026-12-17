// Shared pieces of the extension's pages: messaging with the extension, a small DOM builder, and
// the controls of the BlackLight look (the owner's kit, rebuilt in plain TypeScript): icons,
// buttons, a menu in place of <select>, tooltips in place of `title`, a fold in place of
// <details>, switches, segmented groups, a snackbar and the shape loader.

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api: VsCodeApi =
  typeof acquireVsCodeApi === 'function'
    ? acquireVsCodeApi()
    : { postMessage: () => {}, getState: () => undefined, setState: () => {} };

/** Sends a message to the extension. */
export function send(type: string, data: Record<string, unknown> = {}): void {
  api.postMessage({ type, ...data });
}

/** Saved UI state of the page (selection, zoom), kept while the tab is hidden. */
export function memory<T extends object>(defaults: T): T {
  const saved = (api.getState() as Partial<T> | undefined) ?? {};
  const state = { ...defaults, ...saved };
  return new Proxy(state, {
    set(target, key, value) {
      (target as Record<string | symbol, unknown>)[key] = value;
      api.setState(target);
      return true;
    },
  });
}

export type Child = Node | string | number | false | null | undefined | Child[];
type Attrs = Record<string, unknown> & { class?: string; style?: string };

/** Creates an element: `h('button', { class: 'btn', onclick }, 'Save')`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function')
      element.addEventListener(key.slice(2), value as EventListener);
    else if (key === 'value' && 'value' in element)
      (element as HTMLInputElement).value = String(value);
    else if (key === 'checked') (element as HTMLInputElement).checked = !!value;
    else if (key === 'tip') tip(element, String(value));
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  append(element, children);
  return element;
}

function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else
      parent.appendChild(
        typeof child === 'object' ? child : document.createTextNode(String(child)),
      );
  }
}

/** Replaces the page content, keeping the focused field when it still exists. */
export function render(...children: Child[]): void {
  const app = document.getElementById('app')!;
  const focused = document.activeElement as HTMLElement | null;
  const key = focused?.dataset.key;
  const selection =
    focused instanceof HTMLInputElement
      ? [focused.selectionStart, focused.selectionEnd]
      : undefined;
  app.replaceChildren();
  append(app, children);
  if (key) refocus(app, key, selection);
}

/** Focuses the control with `data-key` again after a rebuild (and its text selection). */
export function refocus(
  root: ParentNode,
  key: string,
  selection?: (number | null)[],
): HTMLElement | null {
  const again = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  again?.focus();
  if (again instanceof HTMLInputElement && selection && again.type === 'text')
    again.setSelectionRange(selection[0] ?? null, selection[1] ?? null);
  return again;
}

/** Runs `build` and gives the keyboard focus back to the control it had, by `data-key`. */
export function keepFocus(root: HTMLElement, build: () => void): void {
  const focused = document.activeElement as HTMLElement | null;
  const key = root.contains(focused) ? focused?.dataset.key : undefined;
  build();
  if (key) refocus(root, key);
}

/** Calls `onState` with every state the extension sends, then says the page is ready. */
export function connect<S>(
  onState: (state: S) => void,
  onResult?: (result: unknown) => void,
): void {
  window.addEventListener(
    'message',
    (event: MessageEvent<{ type: string; state?: S; message?: string; result?: unknown }>) => {
      const message = event.data;
      if (message.type === 'state') onState(message.state as S);
      else if (message.type === 'error') toast(message.message ?? 'Something went wrong.', true);
      else if (message.type === 'result') onResult?.(message.result);
    },
  );
  send('ready');
}

// ——— Icons ———

/**
 * Material Symbols Rounded names the pages use. The font in `media/fonts` is a subset with exactly
 * these glyphs: adding a name means building the subset again (DECISIONS.md, webview icons).
 */
export const ICONS = [
  'add',
  'animation',
  'arrow_downward',
  'arrow_selector_tool',
  'arrow_upward',
  'aspect_ratio',
  'bar_chart',
  'block',
  'brush',
  'category',
  'center_focus_strong',
  'check',
  'check_circle',
  'circle',
  'close',
  'code',
  'colorize',
  'content_copy',
  'crop_square',
  'data_object',
  'delete',
  'description',
  'diagonal_line',
  'edit',
  'error',
  'expand_more',
  'fit_screen',
  'flip',
  'folder',
  'format_color_fill',
  'grid_on',
  'grid_view',
  'highlight',
  'image',
  'ink_eraser',
  'keyboard',
  'label',
  'landscape',
  'layers',
  'link_off',
  'lock',
  'lock_open',
  'map',
  'movie',
  'music_note',
  'my_location',
  'note_add',
  'open_in_new',
  'pause',
  'pentagon',
  'play_arrow',
  'polyline',
  'rectangle',
  'redo',
  'refresh',
  'replay',
  'rotate_90_degrees_cw',
  'save',
  'screen_rotation',
  'search',
  'select_all',
  'settings',
  'smartphone',
  'stop',
  'swap_vert',
  'text_fields',
  'timeline',
  'tune',
  'undo',
  'view_in_ar',
  'visibility',
  'visibility_off',
  'warning',
  'zoom_in',
  'zoom_out',
] as const;
export type IconName = (typeof ICONS)[number];

/**
 * An icon of the font. The name is drawn by CSS (`::before`), so it is never part of the
 * element's text: labels and `textContent` stay what people read.
 */
export function icon(name: IconName, options: { filled?: boolean; size?: number } = {}) {
  return h('span', {
    class: `ms${options.filled ? ' filled' : ''}`,
    'data-icon': name,
    'aria-hidden': 'true',
    style: options.size ? `--ms-size:${options.size}px` : undefined,
  });
}

// ——— Tooltips ———

let bubble: HTMLDivElement | undefined;
let tipTimer: ReturnType<typeof setTimeout> | undefined;
// The last input was a touch: a focus that follows it is the tap's, not the keyboard's.
let touched = false;
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (event) => {
      touched = event.pointerType !== 'mouse' && event.pointerType !== '';
      hideTip();
    },
    { capture: true, passive: true },
  );
  window.addEventListener('keydown', () => (touched = false), { capture: true, passive: true });
}

const canHover = () =>
  typeof matchMedia !== 'function' || matchMedia('(hover: hover) and (pointer: fine)').matches;

function showTip(target: HTMLElement): void {
  const text = target.dataset.tip;
  if (!text) return;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    if (!target.isConnected) return;
    if (!bubble) {
      bubble = h('div', { class: 'm3-tooltip', role: 'tooltip' });
      document.body.append(bubble);
    }
    bubble.textContent = text;
    bubble.classList.add('show');
    const r = target.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, r.left + r.width / 2 - bubble.offsetWidth / 2),
      window.innerWidth - bubble.offsetWidth - 8,
    );
    const top =
      r.top - bubble.offsetHeight - 8 > 8 ? r.top - bubble.offsetHeight - 8 : r.bottom + 8;
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
  }, 350);
}

function hideTip(): void {
  clearTimeout(tipTimer);
  bubble?.classList.remove('show');
}

/**
 * Gives an element a tooltip shown on mouse hover and keyboard focus only, never after a tap. An
 * element without text (an icon button) also takes the text as its `aria-label`.
 */
export function tip<E extends HTMLElement>(target: E, text: string): E {
  const fresh = target.dataset.tip === undefined;
  target.dataset.tip = text;
  if (text && !target.getAttribute('aria-label') && !target.textContent?.trim())
    target.setAttribute('aria-label', text);
  if (!fresh) return target;
  target.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse' && canHover()) showTip(target);
  });
  target.addEventListener('pointerleave', hideTip);
  target.addEventListener('pointerdown', hideTip);
  target.addEventListener('focus', () => {
    if (!touched && target.matches(':focus-visible')) showTip(target);
  });
  target.addEventListener('blur', hideTip);
  return target;
}

// ——— Buttons ———

export type ButtonStyle = 'filled' | 'tonal' | 'outlined' | 'text' | 'danger';

/** A 40 px pill button: `button('Save', () => save(), { style: 'filled', icon: 'save' })`. */
export function button(
  label: string,
  onclick: (event: MouseEvent) => void,
  options: {
    style?: ButtonStyle;
    icon?: IconName;
    tip?: string;
    disabled?: boolean;
    type?: 'button' | 'submit';
    attrs?: Attrs;
  } = {},
): HTMLButtonElement {
  const element = h(
    'button',
    {
      type: options.type ?? 'button',
      class: `btn btn-${options.style ?? 'tonal'} st`,
      disabled: options.disabled,
      onclick,
      ...options.attrs,
    },
    options.icon && icon(options.icon),
    label,
  );
  if (options.tip) tip(element, options.tip);
  return element;
}

/** A 40 × 40 round icon button, named by its tooltip and `aria-label`. */
export function iconButton(
  name: IconName,
  label: string,
  onclick: (event: MouseEvent) => void,
  options: { pressed?: boolean; disabled?: boolean; attrs?: Attrs } = {},
): HTMLButtonElement {
  const on = options.pressed === true;
  const element = h(
    'button',
    {
      type: 'button',
      class: `icon-btn st${on ? ' on' : ''}`,
      'aria-label': label,
      'aria-pressed': options.pressed === undefined ? undefined : String(on),
      disabled: options.disabled,
      onclick,
      ...options.attrs,
    },
    icon(name, { filled: on }),
  );
  return tip(element, label);
}

/** Connected icon buttons (`.btn-group` of the kit) for related actions. */
export function group(label: string, ...buttons: (HTMLElement | null)[]): HTMLElement {
  return h('div', { class: 'icon-group', role: 'group', 'aria-label': label }, buttons);
}

// ——— Text and number fields ———

/** A filled field: label above the value, an optional one-line hint under it. */
export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h(
    'label',
    { class: 'tf' },
    h('span', { class: 'lbl' }, label),
    control,
    hint && h('span', { class: 'hint' }, hint),
  );
}

/** Reads a number typed with a dot or a comma; `undefined` when empty, `NaN` when not a number. */
export function parseNumber(text: string): number | undefined {
  const trimmed = text.trim().replace(',', '.');
  return trimmed === '' ? undefined : Number(trimmed);
}

/**
 * Number field (a text field: no browser spinners) that reports changes on Enter or blur. Arrow up
 * and down step it by `step`; text that is not a number is put back.
 */
export function numberInput(
  key: string,
  value: number | undefined,
  onChange: (value: number | undefined) => void,
  attrs: Attrs & { step?: number; min?: number; max?: number } = {},
): HTMLInputElement {
  const { step = 1, min, max, ...rest } = attrs;
  const shown = value === undefined ? '' : String(Math.round(value * 1000) / 1000);
  const input = h('input', {
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    'data-key': key,
    value: shown,
    ...rest,
    onchange: () => {
      const n = parseNumber(input.value);
      if (n !== undefined && !Number.isFinite(n)) input.value = shown;
      else onChange(n);
    },
    onkeydown: (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const by = (event.shiftKey ? 10 : 1) * step * (event.key === 'ArrowUp' ? 1 : -1);
      let next = Math.round(((parseNumber(input.value) || 0) + by) * 1000) / 1000;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      input.value = String(next);
      onChange(next);
    },
  });
  return input;
}

/** Text input that reports changes. */
export function textInput(
  key: string,
  value: string | undefined,
  onChange: (value: string) => void,
  attrs: Attrs = {},
): HTMLInputElement {
  return h('input', {
    type: 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    'data-key': key,
    value: value ?? '',
    ...attrs,
    onchange: (event: Event) => onChange((event.target as HTMLInputElement).value),
  });
}

// ——— Select (M3 exposed dropdown menu, in place of <select>) ———

export interface Option {
  value: string;
  label: string;
  hint?: string;
  /** Shown at 38 % and not pickable. */
  disabled?: boolean;
}

export interface SelectConfig {
  /** `data-key` of the control: tests and focus keeping find it by this. */
  key: string;
  /** Shown above the value, or read out only when `compact`. */
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  /** A 40 px tonal pill for a toolbar. */
  compact?: boolean;
  /** Shown while the value matches no option. */
  placeholder?: string;
  /** One line under the field. */
  hint?: string;
  tip?: string;
  disabled?: boolean;
}

let menuCount = 0;
const MENU_EDGE = 16;

/**
 * Choosing one of many: a field (or a compact pill) that opens a menu. Arrows move, Enter or Space
 * picks, Escape closes only the menu, letters jump; the menu scrolls its own list. The control
 * (`role="combobox"`) carries `data-key` and `value`.
 */
export function select(config: SelectConfig): HTMLElement {
  const id = `menu-${++menuCount}`;
  const current = config.options.find((o) => o.value === config.value);
  const value = h(
    'span',
    { class: `val${!current && config.placeholder ? ' ph' : ''}` },
    current?.label ?? config.placeholder ?? config.value,
  );
  const control = h(
    'button',
    {
      type: 'button',
      class: `field-btn st${config.compact ? ' compact' : ''}`,
      role: 'combobox',
      'aria-expanded': 'false',
      'aria-controls': id,
      'aria-label': config.label,
      'data-key': config.key,
      disabled: config.disabled,
    },
    !config.compact && h('span', { class: 'lbl' }, config.label),
    value,
    icon('expand_more', { size: 20 }),
  );
  control.value = config.value;
  if (config.tip) tip(control, config.tip);
  const root = h(
    'div',
    { class: `select${config.compact ? ' select--compact' : ''}` },
    control,
    config.hint && h('span', { class: 'hint' }, config.hint),
  );

  let list: HTMLUListElement | undefined;
  let active = 0;

  const enabled = (i: number) => !config.options[i]?.disabled;
  function mark(): void {
    list?.querySelectorAll<HTMLElement>('[role="option"]').forEach((option, i) => {
      option.classList.toggle('active', i === active);
    });
    control.setAttribute('aria-activedescendant', `${id}-${active}`);
    reveal();
  }
  // Scrolls the list itself (never the page) to the active option.
  function reveal(): void {
    const option = list?.querySelector<HTMLElement>(`[data-i="${active}"]`);
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }
  function place(): void {
    if (!list) return;
    if (!root.isConnected) return close();
    const r = control.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return close();
    const width = document.documentElement.clientWidth || window.innerWidth;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 240 && above > below;
    let left = r.left;
    const w = list.offsetWidth;
    if (left + w > width - MENU_EDGE)
      left = Math.max(MENU_EDGE, Math.min(r.right, width - MENU_EDGE) - w);
    else if (left < MENU_EDGE) left = MENU_EDGE;
    list.classList.toggle('up', up);
    Object.assign(list.style, {
      left: `${left}px`,
      minWidth: `${r.width}px`,
      maxHeight: `${Math.max(120, Math.min(320, up ? above : below))}px`,
      top: up ? 'auto' : `${r.bottom + 4}px`,
      bottom: up ? `${window.innerHeight - r.top + 4}px` : 'auto',
    });
  }
  function outside(event: Event): void {
    if (!root.contains(event.target as Node)) close();
  }
  function open(): void {
    if (config.disabled || list) return;
    active = Math.max(
      0,
      config.options.findIndex((o) => o.value === config.value),
    );
    list = h(
      'ul',
      { id, class: 'menu', role: 'listbox', 'aria-label': config.label, popover: 'manual' },
      config.options.map((o, i) =>
        h(
          'li',
          {
            id: `${id}-${i}`,
            role: 'option',
            class: `opt${o.value === config.value ? ' sel' : ''}${o.disabled ? ' off' : ''}`,
            'data-i': i,
            'data-value': o.value,
            'aria-selected': String(o.value === config.value),
            'aria-disabled': o.disabled ? 'true' : undefined,
            onpointerenter: () => ((active = i), mark()),
            onclick: () => pick(i),
          },
          h(
            'span',
            { class: 'grow' },
            h('span', { class: 'opt-label' }, o.label),
            o.hint && h('span', { class: 'opt-hint' }, o.hint),
          ),
          o.value === config.value && icon('check', { size: 18 }),
        ),
      ),
    );
    root.append(list);
    root.classList.add('open');
    control.setAttribute('aria-expanded', 'true');
    // Into the top layer: above everything, never clipped by a card that scrolls.
    try {
      (list as HTMLElement & { showPopover?: () => void }).showPopover?.();
    } catch {
      // Without popover support the menu stays fixed in place.
    }
    place();
    // Labels cut by the menu's width get their full name as a tooltip.
    list.querySelectorAll<HTMLElement>('.opt-label').forEach((label) => {
      if (label.scrollWidth > label.clientWidth + 1) tip(label, label.textContent ?? '');
    });
    void list.offsetWidth;
    list.classList.add('shown');
    mark();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
  }
  function close(): void {
    const leaving = list;
    if (!leaving) return;
    list = undefined;
    root.classList.remove('open');
    control.setAttribute('aria-expanded', 'false');
    control.removeAttribute('aria-activedescendant');
    leaving.classList.remove('shown');
    // Fades out, then leaves the page.
    setTimeout(() => leaving.remove(), 120);
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
  }
  function pick(i: number): void {
    const option = config.options[i];
    if (!option || option.disabled) return;
    close();
    if (option.value !== config.value) config.onChange(option.value);
  }
  function activate(i: number): void {
    active = i;
    mark();
  }
  function move(by: number): void {
    const n = config.options.length;
    for (let k = 0; k < n; k++) {
      active = (active + by + n) % n;
      if (enabled(active)) break;
    }
    mark();
  }
  control.addEventListener('click', () => (list ? close() : open()));
  control.addEventListener('keydown', (event) => {
    if (config.disabled) return;
    if (!list) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        open();
      }
      return;
    }
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'Home') activate(0);
    else if (event.key === 'End') activate(config.options.length - 1);
    else if (event.key === 'Enter' || event.key === ' ') pick(active);
    else if (event.key === 'Escape') {
      // Only the menu closes: never the editor or a panel around it.
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') return close();
    else if (event.key.length === 1) {
      const letter = event.key.toLowerCase();
      const starts = (o: Option) => !o.disabled && o.label.toLowerCase().startsWith(letter);
      const after = config.options.findIndex((o, j) => j > active && starts(o));
      const found = after >= 0 ? after : config.options.findIndex(starts);
      if (found >= 0) activate(found);
      return;
    } else return;
    event.preventDefault();
  });
  return root;
}

/**
 * Options for a zoom-like menu: the fixed levels, plus the current value placed among them when it
 * is between two (reached with the wheel or saved from an older version).
 */
export function levels(
  values: number[],
  current: number,
  label: (value: number) => string,
): Option[] {
  const all = values.includes(current) ? values : [...values, current].sort((a, b) => a - b);
  return all.map((v) => ({ value: String(v), label: label(v) }));
}

// ——— Slider ———

/**
 * A value on a track (the kit's M3 slider): dragged, or moved with the arrow keys. `onInput` is
 * called while it moves, `onChange` once it is let go.
 */
export function slider(config: {
  key: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Text of a value. @defaultValue the number */
  format?: (value: number) => string;
  onInput?: (value: number) => void;
  onChange?: (value: number) => void;
}): HTMLElement & { set(value: number): void } {
  const { min, max, step = 1 } = config;
  const format = config.format ?? ((v: number) => String(Math.round(v * 1000) / 1000));
  const shown = h('span', { class: 'num' });
  const control = h(
    'div',
    {
      class: 'slider__control',
      role: 'slider',
      tabindex: 0,
      'aria-label': config.label,
      'aria-valuemin': min,
      'aria-valuemax': max,
      'data-key': config.key,
    },
    h('span', { class: 'slider__on' }),
    h('span', { class: 'slider__handle' }),
    h('span', { class: 'slider__off' }),
  );
  let value = config.value;
  const set = (next: number) => {
    value = next;
    const share = max > min ? Math.max(0, Math.min(1, (next - min) / (max - min))) : 0;
    control.style.setProperty('--share', String(share));
    control.setAttribute('aria-valuenow', String(next));
    control.setAttribute('aria-valuetext', format(next));
    shown.textContent = format(next);
  };
  const snapped = (next: number) =>
    Math.max(
      min,
      Math.min(max, Math.round((min + Math.round((next - min) / step) * step) * 1e6) / 1e6),
    );
  const at = (event: PointerEvent) => {
    const rect = control.getBoundingClientRect();
    return snapped(min + ((event.clientX - rect.left) / Math.max(1, rect.width)) * (max - min));
  };
  let dragging = false;
  const move = (next: number) => {
    if (next === value) return;
    set(next);
    config.onInput?.(next);
  };
  control.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    control.setPointerCapture(event.pointerId);
    dragging = true;
    control.classList.add('dragging');
    move(at(event));
  });
  control.addEventListener('pointermove', (event) => {
    if (dragging) move(at(event));
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    control.classList.remove('dragging');
    config.onChange?.(value);
  };
  control.addEventListener('pointerup', end);
  control.addEventListener('pointercancel', end);
  control.addEventListener('keydown', (event) => {
    const by = {
      ArrowLeft: -step,
      ArrowDown: -step,
      ArrowRight: step,
      ArrowUp: step,
      PageDown: -(max - min) / 10,
      PageUp: (max - min) / 10,
      Home: -Infinity,
      End: Infinity,
    }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const next = by === -Infinity ? min : by === Infinity ? max : snapped(value + by);
    if (next === value) return;
    move(next);
    config.onChange?.(next);
  });
  set(value);
  return Object.assign(
    h(
      'div',
      { class: 'slider' },
      h('div', { class: 'slider__head' }, h('span', { class: 'lbl' }, config.label), shown),
      control,
    ),
    { set },
  );
}

/**
 * A least and a most on one track: the nearest handle is dragged; the arrow keys move the one that
 * has the focus.
 */
export function rangeSlider(config: {
  key: string;
  label: string;
  value: [number, number];
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onInput?: (value: [number, number]) => void;
  onChange?: (value: [number, number]) => void;
}): HTMLElement {
  const { min, max, step = 1 } = config;
  const format = config.format ?? ((v: number) => String(Math.round(v * 1000) / 1000));
  const value: [number, number] = [...config.value];
  const shown = h('span', { class: 'num' });
  const handles = (['least', 'most'] as const).map((name, i) =>
    h('span', {
      class: 'slider__handle',
      role: 'slider',
      tabindex: 0,
      'aria-label': `${config.label}, ${name}`,
      'data-key': `${config.key}:${name}`,
      onkeydown: (event: KeyboardEvent) => {
        const by = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[
          event.key
        ];
        if (!by) return;
        event.preventDefault();
        if (move(i as 0 | 1, value[i]! + by)) config.onChange?.([...value]);
      },
    }),
  );
  const track = h(
    'div',
    { class: 'slider__control slider__control--range', role: 'group', 'aria-label': config.label },
    h('span', { class: 'slider__off slider__before' }),
    h('span', { class: 'slider__on' }),
    h('span', { class: 'slider__off' }),
    handles,
  );
  const draw = () => {
    (['--from', '--to'] as const).forEach((name, i) => {
      const share = Math.max(0, Math.min(1, (value[i]! - min) / (max - min || 1)));
      track.style.setProperty(name, String(share));
      handles[i]!.setAttribute('aria-valuemin', String(min));
      handles[i]!.setAttribute('aria-valuemax', String(max));
      handles[i]!.setAttribute('aria-valuenow', String(value[i]));
      handles[i]!.setAttribute('aria-valuetext', format(value[i]!));
    });
    shown.textContent =
      value[0] === value[1] ? format(value[0]) : `${format(value[0])} – ${format(value[1])}`;
  };
  function move(i: 0 | 1, to: number): boolean {
    let next = Math.round(Math.round((to - min) / step) * step * 1e6) / 1e6 + min;
    next = Math.max(i === 0 ? min : value[0], Math.min(i === 0 ? value[1] : max, next));
    if (next === value[i]) return false;
    value[i] = next;
    draw();
    config.onInput?.([...value]);
    return true;
  }
  let dragged: 0 | 1 | undefined;
  const at = (event: PointerEvent) => {
    const rect = track.getBoundingClientRect();
    return min + ((event.clientX - rect.left) / Math.max(1, rect.width)) * (max - min);
  };
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    track.setPointerCapture(event.pointerId);
    const to = at(event);
    const [a, b] = value;
    dragged = Math.abs(to - a) < Math.abs(to - b) || (a === b && to < a) ? 0 : 1;
    handles[dragged]!.focus();
    track.classList.add('dragging');
    move(dragged, to);
  });
  track.addEventListener('pointermove', (event) => {
    if (dragged !== undefined) move(dragged, at(event));
  });
  const end = () => {
    if (dragged === undefined) return;
    dragged = undefined;
    track.classList.remove('dragging');
    config.onChange?.([...value]);
  };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);
  draw();
  return h(
    'div',
    { class: 'slider' },
    h('div', { class: 'slider__head' }, h('span', { class: 'lbl' }, config.label), shown),
    track,
  );
}

// ——— Switch, segmented group, tabs ———

/** An on/off option: the whole row toggles (the kit's SwitchRow). */
export function switchRow(config: {
  key: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): HTMLElement {
  const control = h(
    'button',
    {
      type: 'button',
      role: 'switch',
      class: `switch${config.checked ? ' on' : ''}`,
      'aria-checked': String(config.checked),
      'data-key': config.key,
      onclick: () => {
        const next = control.getAttribute('aria-checked') !== 'true';
        control.setAttribute('aria-checked', String(next));
        control.classList.toggle('on', next);
        config.onChange(next);
      },
    },
    h('span', { class: 'knob' }),
  );
  return h(
    'label',
    { class: 'sw st' },
    h(
      'span',
      { class: 'grow' },
      h('span', { class: 't' }, config.label),
      config.hint && h('span', { class: 'muted small' }, config.hint),
    ),
    control,
  );
}

/**
 * Choosing one of 2–4 options, all visible (`radiogroup` of `radio`s). The group carries
 * `data-key`, each option `data-value`.
 */
export function segmented(config: {
  key: string;
  label: string;
  options: { value: string; label: string; icon?: IconName }[];
  value: string;
  onChange: (value: string) => void;
}): HTMLElement {
  return h(
    'div',
    { class: 'segmented', role: 'radiogroup', 'aria-label': config.label, 'data-key': config.key },
    config.options.map((o) =>
      h(
        'button',
        {
          type: 'button',
          role: 'radio',
          class: `st${o.value === config.value ? ' on' : ''}`,
          'aria-checked': String(o.value === config.value),
          'data-value': o.value,
          onclick: () => o.value !== config.value && config.onChange(o.value),
        },
        o.icon && icon(o.icon, { filled: o.value === config.value }),
        o.label,
      ),
    ),
  );
}

/** Sections of a page (the kit's primary tabs). */
export function tabs(
  label: string,
  items: { value: string; label: string; icon: IconName }[],
  value: string,
  onChange: (value: string) => void,
): HTMLElement {
  return h(
    'div',
    { class: 'ptabs', role: 'tablist', 'aria-label': label },
    items.map((t) =>
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          class: `ptab st${t.value === value ? ' on' : ''}`,
          'aria-selected': String(t.value === value),
          onclick: () => t.value !== value && onChange(t.value),
        },
        h('span', { class: 'row1' }, icon(t.icon, { filled: t.value === value }), t.label),
      ),
    ),
  );
}

// ——— Fold (in place of <details>) ———

const openFolds = new Set<string>();

/** A disclosure: the summary row opens its content, which folds in height. Open state kept by key. */
export function fold(key: string, summary: Child, ...content: Child[]): HTMLElement {
  const id = `fold-${key.replace(/[^\w-]/g, '_')}`;
  const isOpen = openFolds.has(key);
  const body = h(
    'div',
    { id, class: 'body', inert: !isOpen },
    h('div', { class: 'inner' }, content),
  );
  const head = h(
    'button',
    {
      type: 'button',
      class: 'head st',
      'aria-expanded': String(isOpen),
      'aria-controls': id,
      'data-key': `fold:${key}`,
    },
    h('span', { class: 'grow' }, summary),
    icon('expand_more', { size: 18 }),
  );
  const root = h('div', { class: `expand${isOpen ? ' open settled' : ''}` }, head, body);
  head.addEventListener('click', () => {
    const next = !root.classList.contains('open');
    if (next) openFolds.add(key);
    else openFolds.delete(key);
    root.classList.toggle('open', next);
    root.classList.remove('settled');
    head.setAttribute('aria-expanded', String(next));
    body.inert = !next;
  });
  body.addEventListener('transitionend', (event) => {
    if (event.target === body) root.classList.toggle('settled', root.classList.contains('open'));
  });
  return root;
}

// ——— Layout pieces ———

/** The page's title row: `h1`, a short muted description on its baseline, actions at its end. */
export function pageTitle(
  title: Node | string,
  description?: Node | string,
  ...actions: (Node | null | false)[]
): HTMLElement {
  const acts = actions.filter((a): a is Node => !!a);
  return h(
    'div',
    { class: 'page-title' },
    h(
      'div',
      { class: 'titles' },
      typeof title === 'string' ? h('h1', {}, title) : title,
      description &&
        (typeof description === 'string'
          ? h('span', { class: 'muted ellipsis' }, description)
          : description),
    ),
    acts.length > 0 && h('div', { class: 'acts' }, acts),
  );
}

/** A card with a head (22 px icon, `h2`, actions) and its content. */
export function card(
  head: { icon: IconName; title: string | Node; actions?: (Node | null | false)[]; class?: string },
  ...content: Child[]
): HTMLElement {
  return h(
    'section',
    { class: `card${head.class ? ` ${head.class}` : ''}` },
    h(
      'div',
      { class: 'card-head' },
      icon(head.icon),
      typeof head.title === 'string' ? h('h2', {}, head.title) : head.title,
      head.actions,
    ),
    content,
  );
}

/** An empty state or a message in place of content: icon, text, actions. */
export function note(name: IconName | 'loading', text: string, ...extra: Child[]): HTMLElement {
  return h(
    'div',
    { class: 'note' },
    name === 'loading' ? loader() : icon(name, { size: 32 }),
    h('p', {}, text),
    extra,
  );
}

// ——— Shape loader ———

// The kit's M3 Expressive loading shapes (exact cubic paths in a 100-unit box): on a 700 ms beat
// the path takes the next shape (cookie, pentagon, pill, sunny, clover, oval) and turns 140°.
const SHAPES = [
  'M39.8 6C45.6 0.8 54.4 0.8 60.2 6C63.1 8.7 67 10.1 71 9.9C78.8 9.6 85.5 15.3 86.6 23C87.1 27 89.2 30.5 92.3 33C98.5 37.7 100 46.4 95.8 53C93.7 56.4 93 60.4 93.8 64.3C95.5 71.9 91.1 79.6 83.7 82C79.9 83.2 76.7 85.8 74.9 89.3C71.2 96.2 63 99.2 55.7 96.3C52.1 94.8 47.9 94.8 44.3 96.3C37 99.2 28.8 96.2 25.1 89.3C23.3 85.8 20.1 83.2 16.3 82C8.9 79.6 4.5 71.9 6.2 64.3C7 60.4 6.3 56.4 4.2 53C0 46.4 1.5 37.7 7.7 33C10.8 30.5 12.9 27 13.4 23C14.5 15.3 21.2 9.6 29 9.9C33 10.1 36.9 8.7 39.8 6Z',
  'M40.4 7.9C46.1 3.8 53.9 3.8 59.6 7.9C70.4 15.4 81.1 23 91.8 30.6C97.6 34.6 100 42 97.8 48.7C93.7 60.8 89.7 72.9 85.6 85C83.4 91.7 77.1 96.2 70.1 96.2C56.7 96.2 43.3 96.2 29.9 96.2C22.9 96.2 16.6 91.7 14.4 85C10.3 72.9 6.3 60.8 2.2 48.7C0 42 2.4 34.6 8.2 30.6C18.9 23 29.6 15.4 40.4 7.9Z',
  'M61.6 0.5C81.6 2.5 97.5 18.4 99.5 38.4C99.7 39.9 99.8 41.3 100 42.8C99.9 54.4 95.3 65.5 87.1 73.7C82.6 78.1 78.1 82.6 73.7 87.1C65.5 95.3 54.4 99.9 42.8 100C41.3 99.8 39.9 99.7 38.4 99.5C18.4 97.5 2.5 81.6 0.5 61.6C0.3 60.1 0.2 58.7 0 57.2C0.1 45.6 4.7 34.5 12.9 26.3C17.4 21.9 21.9 17.4 26.3 12.9C34.5 4.7 45.6 0.1 57.2 0C58.7 0.2 60.1 0.3 61.6 0.5Z',
  'M97.5 45C100 47.9 100 52.1 97.5 55C95 58 92.5 61 89.9 63.9C88.9 65.2 88.2 66.7 88.1 68.4C87.8 72.3 87.5 76.2 87.2 80C86.9 83.8 83.8 86.9 80 87.2C76.2 87.5 72.3 87.8 68.4 88.1C66.7 88.2 65.2 88.9 63.9 89.9C61 92.5 58 95 55 97.5C52.1 100 47.9 100 45 97.5C42 95 39 92.5 36.1 89.9C34.8 88.9 33.3 88.2 31.6 88.1C27.7 87.8 23.8 87.5 20 87.2C16.2 86.9 13.1 83.8 12.8 80C12.5 76.2 12.2 72.3 11.9 68.4C11.8 66.7 11.1 65.2 10.1 63.9C7.5 61 5 58 2.5 55C0 52.1 0 47.9 2.5 45C5 42 7.5 39 10.1 36.1C11.1 34.8 11.8 33.3 11.9 31.6C12.2 27.7 12.5 23.8 12.8 20C13.1 16.2 16.2 13.1 20 12.8C23.8 12.5 27.7 12.2 31.6 11.9C33.3 11.8 34.8 11.1 36.1 10.1C39 7.5 42 5 45 2.5C47.9 0 52.1 0 55 2.5C58 5 61 7.5 63.9 10.1C65.2 11.1 66.7 11.8 68.4 11.9C72.3 12.2 76.2 12.5 80 12.8C83.8 13.1 86.9 16.2 87.2 20C87.5 23.8 87.8 27.7 88.1 31.6C88.2 33.3 88.9 34.8 89.9 36.1C92.5 39 95 42 97.5 45Z',
  'M91.9 62.1C100 80.9 81 100 62.2 91.9C60.8 91.3 59.5 90.7 58.1 90.1C52.9 87.9 47.1 87.9 41.9 90.1C40.6 90.7 39.2 91.3 37.9 91.9C19.1 100 0 81 8.1 62.2C8.7 60.8 9.3 59.5 9.9 58.1C12.1 52.9 12.1 47.1 9.9 41.9C9.3 40.6 8.7 39.2 8.1 37.9C0 19.1 19 0 37.8 8.1C39.2 8.7 40.5 9.3 41.9 9.9C47.1 12.1 52.9 12.1 58.1 9.9C59.4 9.3 60.8 8.7 62.1 8.1C80.9 0 100 19 91.9 37.8C91.3 39.2 90.7 40.5 90.1 41.9C87.9 47.1 87.9 52.9 90.1 58.1C90.7 59.4 91.3 60.8 91.9 62.1Z',
  'M77.7 2.3C88.3 4.5 95.5 11.7 97.7 22.3C100 32.8 97.1 45.9 89.8 58.5C82.4 71.2 71.2 82.4 58.5 89.8C45.9 97.1 32.8 100 22.3 97.7C11.7 95.5 4.5 88.3 2.3 77.7C0 67.2 2.9 54.1 10.2 41.5C17.6 28.8 28.8 17.6 41.5 10.2C54.1 2.9 67.2 0 77.7 2.3Z',
];

/** The M3 shape loader, for waiting in place. */
export function loader(label = 'Loading'): HTMLElement {
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svgNs, 'path');
  path.setAttribute('d', SHAPES[0]!);
  svg.append(path);
  const host = h('span', { class: 'shape-loader', role: 'progressbar', 'aria-label': label }, svg);
  const still =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still) {
    let step = 0;
    const timer = setInterval(() => {
      if (!host.isConnected && step > 0) return clearInterval(timer);
      step++;
      path.setAttribute('d', SHAPES[step % SHAPES.length]!);
      path.style.transform = `rotate(${step * 140}deg)`;
    }, 700);
  }
  return host;
}

// ——— Snackbar ———

let snack: HTMLElement | undefined;
let snackTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows a message at the bottom of the page for a few seconds (7 s for an error). */
export function toast(text: string, error = false): void {
  if (!snack) {
    snack = h(
      'div',
      { class: 'snackbar', role: 'status', 'aria-live': 'polite' },
      h('span', { class: 'grow' }),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-text st',
          onclick: () => snack?.classList.remove('visible'),
        },
        'Dismiss',
      ),
    );
    document.body.append(snack);
    void snack.offsetWidth;
  }
  snack.firstElementChild!.textContent = text;
  snack.classList.toggle('error', error);
  snack.classList.add('visible');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => snack?.classList.remove('visible'), error ? 7000 : 4000);
}

// ——— Colors for canvases ———

/** A color role of the theme (`--primary`), for drawing on a canvas. */
export function role(name: string): string {
  const value =
    typeof getComputedStyle === 'function'
      ? getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim()
      : '';
  return value || '#888888';
}

// ——— Images ———

/** Loads an image once per URL. */
const images = new Map<string, HTMLImageElement>();
export function image(url: string, onLoad?: (img: HTMLImageElement) => void): HTMLImageElement {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    images.set(url, img);
  }
  const loaded = img;
  if (onLoad) {
    // Never synchronously: callers write `const img = image(url, () => use(img))`, and a cached
    // image called back before `img` was assigned (a TDZ error that aborted every re-render).
    if (loaded.complete && loaded.naturalWidth) queueMicrotask(() => onLoad(loaded));
    else loaded.addEventListener('load', () => onLoad(loaded), { once: true });
  }
  return loaded;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
