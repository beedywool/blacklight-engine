// One press of the pointer, from pointerdown to its end.

export interface PressHandlers {
  /** Each move, once the press is a drag. */
  move(event: PointerEvent): void;
  /** `kept` is false when Escape or the system gave the drag up. */
  end(moved: boolean, kept: boolean): void;
}

/** Follows a press; it is a drag once the pointer moved `from` pixels. */
export function followPress(event: PointerEvent, handlers: PressHandlers, from = 4): void {
  const { clientX, clientY, pointerId } = event;
  const off = new AbortController();
  const options = { signal: off.signal };
  let moved = false;
  const stop = (kept: boolean) => {
    off.abort();
    handlers.end(moved, kept);
  };
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerId !== pointerId) return;
      if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < from) return;
      moved = true;
      handlers.move(e);
    },
    options,
  );
  window.addEventListener('pointerup', (e) => e.pointerId === pointerId && stop(true), options);
  window.addEventListener(
    'pointercancel',
    (e) => e.pointerId === pointerId && stop(false),
    options,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      stop(false);
    },
    { ...options, capture: true },
  );
}
