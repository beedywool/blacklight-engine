import { markRaw, shallowReactive } from 'vue';
import {
  GameObject,
  type Cell,
  type Point,
  type TilemapLayer,
  type UiScreenHandle,
} from '@blacklight/core';
import { Graphics } from 'pixi.js';
import {
  LocalController,
  type Battle,
  type BattleAction,
  type BattleCommand,
  type BattleController,
  type BattleEvent,
  type BattleResult,
  type BattleState,
  type BattleUnit,
  type ReachedCell,
} from '../../battle/index';
import { isCommand, type MenuPick } from './menu';
import { Playback } from './playback';
import TacticsHud from './TacticsHud.vue';
import { TacticsUnit } from './tactics-unit';

const STEP_TIME = 130;
/** Pointer travel (design px) that turns a press into a drag of the map. */
const DRAG = 12;

const DIRECTIONS: Record<string, readonly [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/** What the player is doing. @internal */
export type TacticsMode = 'idle' | 'select' | 'move' | 'menu' | 'target' | 'phase' | 'over';

/** What the view and its HUD share. @internal */
export interface TacticsState {
  mode: TacticsMode;
  /** Unit the player decides for. */
  unit: string | null;
  cursor: Cell;
  command: BattleCommand | null;
  /** Units that can be aimed at. */
  targets: readonly string[];
  /** Units the command would touch where the cursor is. */
  aimed: readonly string[];
  /** Where the unit stands for the player: walked, not yet played. */
  from: Cell | null;
}

/** What outlives a snapshot: a restored view finds its battle again by key. */
interface Session {
  battle: Battle;
  controller: BattleController;
  finished: Promise<BattleResult>;
  resolve: (result: BattleResult) => void;
  figures?: TacticsView['figures'];
  onEvent?: TacticsView['onEvent'];
}
const sessions = new Map<number, Session>();
let nextSession = 1;

const same = (a: Cell, b: Cell) => a.column === b.column && a.row === b.row;

/**
 * Plays a battle on a map: move and attack ranges, units walking, menus and numbers, with gamepad,
 * keyboard, mouse and touch. Spawn it in a layer above the ground; cells are placed by the
 * tilemap, so orthogonal and isometric maps both work. The battle's board must have the size of
 * the map (`boardFromTilemap`).
 *
 * @example
 * ```ts
 * const map = this.spawn(TilemapLayer, { map: ridge, layer: 'ground' });
 * const battle = createBattle(rpg, {
 *   seed: 7,
 *   board: boardFromTilemap(ridge, { 2: 'forest', 3: 'wall' }, 'plain'),
 *   party: [memberUnit(rpg, noor, undefined, { cell: { column: 1, row: 4 } })],
 *   enemies: [{ enemy: 'moth', cell: { column: 8, row: 3 } }],
 * });
 * const view = this.spawn(TacticsView, { battle, map, layer: 'ground', unitLayer: 'actors' });
 * const result = await view.finished;
 * ```
 */
export class TacticsView extends GameObject {
  static override serialize = [
    'session',
    'map',
    'unitLayer',
    'figureIds',
    'speed',
    'summary',
    'minCell',
  ];

  /** The battle; it must have a board. */
  battle!: Battle;
  /** The map the board was made from. */
  map!: TilemapLayer;
  /** Who decides for the other side: an online `Duel`. @defaultValue the enemies' AI */
  controller?: BattleController;
  /** Layer of the figures, sorted by depth for an isometric map. @defaultValue the scene's default layer */
  unitLayer?: string;
  /**
   * Spawns the object of a unit (anchored at its feet) and returns it; the view places, moves and
   * hides it. @defaultValue {@link TacticsUnit}
   */
  figures?: (unit: BattleUnit) => GameObject;
  /** Called before each event is shown; a promise holds the next one back. */
  onEvent?: (event: BattleEvent) => void | Promise<void>;
  /** 2 is twice as fast, 0 shows everything at once. */
  speed = 1;
  /** Show the result and the rewards at the end. */
  summary = true;
  /**
   * Smallest height of a cell on screen, in CSS px: on a phone the camera zooms in until cells can
   * be touched. 0 leaves the camera alone.
   */
  minCell = 40;

  /** @internal */
  readonly hud: TacticsState = shallowReactive<TacticsState>({
    mode: 'idle',
    unit: null,
    cursor: { column: 0, row: 0 },
    command: null,
    targets: [],
    aimed: [],
    from: null,
  });
  /** @internal */
  playback!: Playback;
  private session = 0;
  private figureIds: Record<string, number> = {};
  private range: ReachedCell[] = [];
  private decide: ((actions: BattleAction[] | null) => void) | undefined;
  /** Bumped when a snapshot is restored: what was being shown belongs to another time. */
  private generation = 0;
  private restarting = false;
  private screen: UiScreenHandle | undefined;
  private readonly overlay = new Graphics();
  private readonly marker = new Graphics();
  private drag: { from: Point; camera: Point; moved: boolean } | undefined;
  private lastPointer: Point = { x: NaN, y: NaN };
  private baseZoom = 1;
  private walking = false;

  /**
   * Resolves with the result once the player has seen the end. It never does if the scene stops
   * first.
   */
  get finished(): Promise<BattleResult> {
    return sessions.get(this.session)!.finished;
  }

  override create(): void {
    const { board } = this.battle.setup;
    if (!board)
      throw new Error('TacticsView needs a battle with a board: pass `board` to createBattle().');
    if (board.columns !== this.map.columns || board.rows !== this.map.rows)
      throw new Error(
        `The board is ${board.columns}×${board.rows} cells and the map ${this.map.columns}×${this.map.rows}: make the board with boardFromTilemap() from the same map.`,
      );
    if (this.map.projection === 'staggered')
      throw new Error(
        'TacticsView counts distances in rows and columns, which a staggered map shifts: use an orthogonal or isometric map.',
      );
    let resolve!: (result: BattleResult) => void;
    const finished = new Promise<BattleResult>((r) => (resolve = r));
    this.session = nextSession++;
    const controller = this.controller ?? new LocalController(this.battle);
    const { battle, figures, onEvent } = this;
    sessions.set(this.session, {
      battle: markRaw(battle),
      controller: markRaw(controller),
      finished,
      resolve,
      figures,
      onEvent,
    });
    this.start(true);
  }

  override onRestore(): void {
    const session = sessions.get(this.session);
    if (!session)
      throw new Error('This snapshot of a TacticsView comes from another run of the game.');
    Object.assign(this, session);
  }

  /** @internal */
  override snapshotState() {
    return { state: JSON.parse(JSON.stringify(this.battle.state)) };
  }

  /** @internal */
  override restoreState(saved: Record<string, unknown>): void {
    const session = sessions.get(this.session);
    // An online duel cannot go back alone.
    if (!session || !(session.controller instanceof LocalController)) return;
    session.battle.load(saved.state as BattleState);
    this.restarting = true;
  }

  override onDestroy(): void {
    this.generation++;
    this.playback?.stop();
    this.screen?.close();
    this.screen = undefined;
  }

  private start(opening: boolean): void {
    const generation = ++this.generation;
    const session = sessions.get(this.session)!;
    this.controller = session.controller;
    this.playback?.stop();
    this.playback = markRaw(
      new Playback(this.battle, {
        side: this.controller.side ?? 'party',
        speed: () => this.speed,
        onEvent: (event) => this.showEvent(event),
        // The scene's clock: a paused game pauses the battle.
        wait: (ms) => new Promise((resolve) => this.after(ms, resolve)),
      }),
    );
    this.decide = undefined;
    Object.assign(this.hud, { mode: 'idle', unit: null, command: null, targets: [], aimed: [] });
    this.hud.from = null;
    this.addChild(this.overlay, this.marker);
    for (const unit of this.battle.state.units) this.placeFigure(unit);
    const own = this.battle.units(this.controller.side ?? 'party')[0];
    this.hud.cursor = { ...(own?.cell ?? { column: 0, row: 0 }) };
    if (opening) {
      this.baseZoom = this.scene.camera.zoom;
      this.fitZoom();
      const { x, y } = this.seen(this.hud.cursor);
      this.scene.camera.centerOn(x, y);
      this.keepOnMap();
    }
    this.screen?.close();
    this.screen = this.scene.ui.open(TacticsHud, { view: markRaw(this) });
    this.redraw();
    void this.run(generation, opening && this.battle.log.actions.length === 0);
  }

  private async run(generation: number, opening: boolean): Promise<void> {
    const { controller, playback, battle } = this;
    const live = () => generation === this.generation;
    if (opening) await playback.play(battle.opening);
    while (live()) {
      const waiting = controller!.waiting();
      if (waiting.length > 0) {
        const actions = await this.ask(waiting);
        if (!live()) return;
        if (actions) controller!.choose(actions);
        if (controller!.waiting().length > 0) continue;
      }
      const steps = await controller!.next();
      if (!live()) return;
      if (steps.length === 0) break;
      for (const step of steps) {
        await playback.play(step.events);
        if (!live()) return;
      }
    }
    if (!live()) return;
    this.hud.mode = 'over';
    if (!this.summary) this.done();
  }

  /** @internal The player closed the result. */
  done(): void {
    const { result } = this.battle;
    this.hud.mode = 'idle';
    this.screen?.close();
    this.screen = undefined;
    const session = sessions.get(this.session);
    if (result && session) session.resolve(result);
  }

  // The player's turn

  private ask(waiting: string[]): Promise<BattleAction[] | null> {
    const done = new Promise<BattleAction[] | null>((resolve) => (this.decide = resolve));
    if (this.battle.setup.order === 'phases') {
      // The cursor stays near what just happened.
      const first = this.battle.unit(waiting[0]!);
      this.hud.mode = 'select';
      if (!waiting.some((id) => same(this.battle.unit(id).cell!, this.hud.cursor)))
        this.point(first.cell!);
    } else this.begin(waiting[0]!);
    this.redraw();
    return done;
  }

  private begin(id: string): void {
    const { hud } = this;
    const unit = this.battle.unit(id);
    hud.unit = id;
    hud.from = { ...unit.cell! };
    this.playback.active.value = id;
    this.range = this.battle.moveRange(id);
    this.point(unit.cell!);
    hud.mode = this.range.length > 1 ? 'move' : 'menu';
    this.redraw();
  }

  private settle(actions: BattleAction[] | null): void {
    const { decide } = this;
    this.decide = undefined;
    Object.assign(this.hud, { mode: 'idle', unit: null, command: null, targets: [], aimed: [] });
    this.redraw();
    decide?.(actions);
  }

  /** @internal Moves the cursor one cell. */
  steer(direction: string): void {
    const [columns, rows] = DIRECTIONS[direction] ?? this.diagonal(direction);
    const cell = this.map.grid.step(this.hud.cursor, columns, rows);
    if (this.map.grid.contains(cell.column, cell.row)) this.point(cell);
  }

  /** On an isometric board, a diagonal of the stick follows a row or a column. */
  private diagonal(direction: string): readonly [number, number] {
    const down = direction.startsWith('down');
    const right = direction.endsWith('right');
    if (this.map.projection === 'isometric')
      return down ? (right ? [1, 0] : [0, 1]) : right ? [0, -1] : [-1, 0];
    return [right ? 1 : -1, down ? 1 : -1];
  }

  /** @internal Next unit to play, or next target. */
  cycle(by: number): void {
    const ids =
      this.hud.mode === 'target'
        ? this.hud.targets
        : this.hud.mode === 'select'
          ? this.controller!.waiting()
          : [];
    if (ids.length === 0) return;
    const at = ids.findIndex((id) => same(this.cellOf(id), this.hud.cursor));
    this.point(this.cellOf(ids[(at + by + ids.length) % ids.length]!));
  }

  private cellOf(id: string): Cell {
    const { unit, from } = this.hud;
    return id === unit && from ? from : this.battle.unit(id).cell!;
  }

  private point(cell: Cell): void {
    this.hud.cursor = { column: cell.column, row: cell.row };
    this.aim();
    this.redraw();
  }

  /** @internal The unit seen on a cell, the walk being prepared included. */
  unitAt(cell: Cell): BattleUnit | undefined {
    return this.battle.units().find((u) => same(this.cellOf(u.id), cell));
  }

  private aim(): void {
    const { hud, battle } = this;
    if (hud.mode !== 'target') return;
    const id = this.unitAt(hud.cursor)?.id;
    const target =
      id && hud.targets.includes(id)
        ? id
        : // A fallen ally lies where it fell.
          hud.targets.find((t) => same(battle.unit(t).cell!, hud.cursor));
    hud.aimed = battle.affected(hud.unit!, hud.command!, target, hud.from!);
  }

  /** @internal Uses the cell under the cursor. */
  async pick(): Promise<void> {
    const { hud, battle } = this;
    if (this.walking) return;
    if (hud.mode === 'select') {
      const unit = this.unitAt(hud.cursor);
      if (unit && this.controller!.waiting().includes(unit.id)) this.begin(unit.id);
      else hud.mode = 'phase';
    } else if (hud.mode === 'move') {
      const cell = this.range.find((c) => same(c, hud.cursor));
      if (!cell) return;
      const path = battle.path(hud.unit!, cell) ?? [];
      hud.from = { column: cell.column, row: cell.row };
      await this.walk(hud.unit!, path);
      // The time to decide can run out during the walk.
      if (hud.unit && hud.mode === 'move') hud.mode = 'menu';
    } else if (hud.mode === 'target') {
      if (hud.aimed.length === 0) return;
      const single = hud.targets.length > 0;
      const target = single
        ? hud.targets.find((id) => same(this.cellOf(id), hud.cursor))
        : undefined;
      if (single && !target) return;
      const action = { ...hud.command!, unit: hud.unit!, ...(target && { target }) };
      this.commit(action as BattleAction);
    }
    this.redraw();
  }

  private commit(action: BattleAction): void {
    const { unit, from } = this.hud;
    const walked = !same(from!, this.battle.unit(unit!).cell!);
    this.settle([...(walked ? [{ type: 'move' as const, unit: unit!, to: from! }] : []), action]);
  }

  /** @internal A command of the menu. */
  command(pick: MenuPick): void {
    const { hud, battle } = this;
    if (!isCommand(pick)) {
      this.commit({ type: pick.type, unit: hud.unit! });
      return;
    }
    hud.command = pick;
    hud.targets = battle.targets(hud.unit!, pick, hud.from!);
    hud.mode = 'target';
    const [first] = hud.targets;
    this.point(first ? this.cellOf(first) : hud.from!);
  }

  /** @internal */
  endPhase(): void {
    this.settle([{ type: 'end-phase', side: this.controller!.side! }]);
  }

  /** @internal One step back; `false` when there is none. */
  cancel(): boolean {
    const { hud, battle } = this;
    if (this.walking) return true;
    const phases = battle.setup.order === 'phases';
    if (hud.mode === 'target') {
      hud.mode = 'menu';
      hud.command = null;
      this.point(hud.from!);
    } else if (hud.mode === 'menu' && this.range.length > 1) {
      this.putBack();
      hud.mode = 'move';
      this.point(hud.from!);
    } else if ((hud.mode === 'menu' || hud.mode === 'move') && phases) {
      hud.unit = null;
      hud.mode = 'select';
    } else if (hud.mode === 'phase') hud.mode = 'select';
    else return false;
    this.redraw();
    return true;
  }

  /** @internal Whether {@link cancel} would do something, for the back button. */
  get canCancel(): boolean {
    const { mode } = this.hud;
    const phases = this.battle.setup.order === 'phases';
    return (
      mode === 'target' ||
      mode === 'phase' ||
      (mode === 'menu' && (phases || this.range.length > 1)) ||
      (mode === 'move' && phases)
    );
  }

  /** The walk was not played yet: the figure goes back where the unit still is. */
  private putBack(): void {
    const unit = this.battle.unit(this.hud.unit!);
    this.hud.from = { ...unit.cell! };
    this.placeFigure(unit);
  }

  // Figures

  /** @internal The object of a unit. */
  figure(id: string): GameObject | undefined {
    const object = this.figureIds[id];
    return object === undefined ? undefined : this.scene.objects.find((o) => o.id === object);
  }

  private placeFigure(unit: BattleUnit): void {
    let figure = this.figure(unit.id);
    const at = this.map.cellToScene(unit.cell!.column, unit.cell!.row);
    if (!figure) {
      figure = this.figures
        ? this.figures(unit)
        : this.scene.spawn(TacticsUnit, {
            side: unit.side,
            size: Math.min(this.map.cellWidth, this.map.cellHeight * 2) * this.map.scale.x,
            ...(this.unitLayer && { layer: this.unitLayer }),
          });
      this.figureIds[unit.id] = figure.id;
    }
    figure.elevation = at.elevation;
    figure.teleport(at.x, at.y);
    figure.alpha = unit.fled ? 0 : unit.hp > 0 ? 1 : 0.25;
  }

  private async walk(id: string, path: readonly Cell[]): Promise<void> {
    const figure = this.figure(id);
    if (!figure) return;
    this.walking = true;
    for (const cell of path) {
      const { x, y, elevation } = this.map.cellToScene(cell.column, cell.row);
      if (this.speed > 0 && Number.isFinite(this.speed)) {
        const duration = STEP_TIME / this.speed;
        figure.tween({ x, y, elevation }, { duration, ease: 'linear' });
        await new Promise<void>((resolve) => this.after(duration, resolve));
      }
      figure.elevation = elevation;
      figure.x = x;
      figure.y = y;
    }
    this.walking = false;
  }

  private async showEvent(event: BattleEvent): Promise<void> {
    if ('unit' in event && (event.type === 'turn' || event.type === 'action'))
      this.follow(this.battle.unit(event.unit).cell!);
    await this.onEvent?.(event);
    if (event.type === 'move') {
      const { path } = event;
      const end = path.at(-1)!;
      const figure = this.figure(event.unit);
      const at = this.map.cellToScene(end.column, end.row);
      this.follow(end);
      // The player already saw this walk while choosing.
      if (figure && Math.hypot(figure.x - at.x, figure.y - at.y) > 1)
        await this.walk(event.unit, path);
    }
    const alpha = event.type === 'defeated' ? 0.25 : event.type === 'revived' ? 1 : undefined;
    if (alpha !== undefined) {
      const figure = this.figure((event as { unit: string }).unit);
      if (figure) figure.alpha = alpha;
    }
    this.redraw();
  }

  // Drawing and pointer

  /** A cell as it is seen: raised cells higher. */
  private seen(cell: Cell): Point {
    const { x, y, elevation } = this.map.cellToScene(cell.column, cell.row);
    return { x, y: y - elevation };
  }

  private outline(cell: Cell, scale: number): Point[] {
    const { grid } = this.map;
    const center = grid.center(cell.column, cell.row);
    const at = this.seen(cell);
    const zoom = this.map.scale;
    return grid.outline(cell.column, cell.row, scale).map((p) => ({
      x: at.x + (p.x - center.x) * zoom.x - this.x,
      y: at.y + (p.y - center.y) * zoom.y - this.y,
    }));
  }

  private redraw(): void {
    const { hud, overlay, marker } = this;
    overlay.clear();
    marker.clear();
    const paint = (cells: readonly Cell[], color: number, alpha: number) => {
      for (const cell of cells) overlay.poly(this.outline(cell, 0.94)).fill({ color, alpha });
    };
    if (hud.mode === 'move') {
      paint(this.range, 0x4f8cff, 0.45);
      const way = this.range.some((c) => same(c, hud.cursor))
        ? (this.battle.path(hud.unit!, hud.cursor) ?? [])
        : [];
      paint(way, 0xffffff, 0.35);
    } else if (hud.mode === 'target') {
      const good = /ally|allies|self/.test(
        this.battle.definitionOf(hud.unit!, hud.command!)?.target ?? '',
      );
      const color = good ? 0x3fd07f : 0xff4d4d;
      paint(this.battle.rangeCells(hud.unit!, hud.command!, hud.from!), color, 0.3);
      paint(
        hud.aimed.map((id) => this.cellOf(id)),
        color,
        0.5,
      );
    }
    if (hud.mode === 'select')
      for (const id of this.controller!.waiting())
        overlay.poly(this.outline(this.cellOf(id), 0.94)).stroke({ color: 0x9cc2ff, width: 2 });
    if (hud.mode === 'select' || hud.mode === 'move' || hud.mode === 'target')
      marker
        .poly(this.outline(hud.cursor, 1))
        .stroke({ color: 0x000000, width: 6 })
        .poly(this.outline(hud.cursor, 1))
        .stroke({ color: 0xffffff, width: 3 });
  }

  override update(): void {
    if (this.restarting) {
      this.restarting = false;
      this.walking = false;
      this.start(false);
      return;
    }
    this.fitZoom();
    // The time to decide ran out, or the duel ended.
    if (this.decide && this.controller!.waiting().length === 0) {
      if (this.hud.unit) this.putBack();
      this.settle(null);
    }
    if (!this.game.input.blocked) this.readPointer();
    const { mode, cursor } = this.hud;
    if (mode !== 'idle' && mode !== 'over' && !this.drag) this.follow(cursor);
  }

  private readPointer(): void {
    const { screen, pressed, released, down } = this.scene.pointer;
    const touch = this.game.input.pointer.type === 'touch';
    const { camera } = this.scene;
    const cell = this.map.pickCell(this.scene.pointer.x, this.scene.pointer.y);
    const picking =
      this.hud.mode === 'select' || this.hud.mode === 'move' || this.hud.mode === 'target';
    if (pressed)
      this.drag = { from: { ...screen }, camera: { x: camera.x, y: camera.y }, moved: false };
    const { drag } = this;
    if (drag && (down || released)) {
      const dx = screen.x - drag.from.x;
      const dy = screen.y - drag.from.y;
      if (Math.hypot(dx, dy) * (this.game.viewport?.scale ?? 1) > DRAG) drag.moved = true;
      if (drag.moved) {
        camera.unfollow();
        camera.centerOn(drag.camera.x - dx / camera.zoom, drag.camera.y - dy / camera.zoom);
        this.keepOnMap();
      }
    }
    // The mouse moves the cursor only when it moves: a gamepad player's mouse lies still.
    const still = screen.x === this.lastPointer.x && screen.y === this.lastPointer.y;
    if (picking && cell && !touch && !still && !drag?.moved && !Number.isNaN(this.lastPointer.x))
      if (!same(cell, this.hud.cursor)) this.point(cell);
    this.lastPointer = { ...screen };
    if (!released) return;
    this.drag = undefined;
    if (!drag || !picking || !cell) return;
    if (drag.moved) {
      // The cursor comes along, or the camera would go back to it.
      const { x, y } = camera;
      this.point(this.map.pickCell(x, y) ?? this.hud.cursor);
      return;
    }
    const again = same(cell, this.hud.cursor);
    if (!again) this.point(cell);
    // A finger covers what it touches: the first tap shows what the command would do.
    if (this.hud.mode !== 'target' || !touch || again) void this.pick();
  }

  /** Brings a cell back inside the middle of the screen. */
  private follow(cell: Cell): void {
    const { camera } = this.scene;
    const { x, y } = this.seen(cell);
    const { width, height } = camera.view;
    const mx = width * 0.25;
    const goal = {
      x: Math.min(x + mx, Math.max(x - mx, camera.x)),
      // Higher than the middle: the bottom of the screen is for the menus.
      y: Math.min(y + height * 0.25, Math.max(y - height * 0.05, camera.y)),
    };
    const ease = this.speed > 0 ? 0.15 : 1;
    camera.centerOn(camera.x + (goal.x - camera.x) * ease, camera.y + (goal.y - camera.y) * ease);
    this.keepOnMap();
  }

  /** Never shows more void than needed; the HUD covers the bottom, so half a screen may go there. */
  private keepOnMap(): void {
    const { camera } = this.scene;
    const { area } = this.map;
    const { width, height } = camera.view;
    const limit = (value: number, start: number, size: number, seen: number, spare: number) => {
      const room = Math.max(0, size / 2 - seen / 2 + spare);
      const middle = start + size / 2;
      return Math.min(middle + room, Math.max(middle - room, value));
    };
    camera.centerOn(
      limit(camera.x, area.x, area.width, width, width * 0.15),
      limit(camera.y, area.y, area.height, height, height * 0.25),
    );
  }

  private fitZoom(): void {
    const scale = this.game.viewport?.scale;
    if (!this.minCell || !scale) return;
    const size = Math.min(this.map.cellWidth, this.map.cellHeight) * this.map.scale.y * scale;
    const wanted = Math.max(this.baseZoom, this.minCell / size);
    if (Math.abs(this.scene.camera.zoom - wanted) > 1e-3) this.scene.camera.zoom = wanted;
  }
}
