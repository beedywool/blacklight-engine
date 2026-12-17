import type { Cell } from '@blacklight/core';
import { facingOfObject, facingOfStep, facingTowards, setFacing, STEPS } from './facing';
import type { EventContext, StepDirection, Walker } from './context';
import type { RpgMap } from './map';
import type { Run } from './run';
import type { Notice } from './screens';
import { silentScreens } from './silent';

/** The functions a script gets, bound to its run: each one refuses to act once it is stopped. */
export function createContext(map: RpgMap, run: Run): EventContext {
  const { scene, rpg } = map;
  const { game } = scene;
  const state = game.state as unknown as {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    is(key: string): boolean;
    add(key: string, amount?: number): number;
  };
  const props = run.event?.props ?? {};
  const screens = () => rpg.config.screens ?? silentScreens;
  const notice = (what: Notice) => map.window(run, (view) => view.notice(what));
  const told = async (quiet: boolean | undefined, what: Notice) => {
    if (!quiet) await notice(what);
  };
  const quest = (id: string, status: 'started' | 'advanced' | 'completed' | 'failed'): Notice => ({
    type: 'quest',
    quest: id,
    status,
  });

  const context: EventContext = {
    scene,
    game,
    rpg,
    state: game.state,
    event: run.event,
    get hero() {
      return map.hero;
    },
    notice,

    say(text, options = {}) {
      const speaker =
        options.speaker === undefined ? String(props.speaker ?? '') : (options.speaker ?? '');
      const portrait =
        options.portrait ?? (options.speaker === undefined ? String(props.portrait ?? '') : '');
      return map.window(run, (view) =>
        view.say({
          text,
          ...(options.values && { values: options.values }),
          ...(speaker && { speaker }),
          ...(portrait && { portrait }),
        }),
      );
    },

    async choose(
      choices: readonly string[] | Record<string, string>,
      options: { cancel?: unknown } = {},
    ) {
      const names = Array.isArray(choices) ? undefined : Object.keys(choices);
      const texts = Array.isArray(choices) ? (choices as string[]) : Object.values(choices);
      if (texts.length === 0)
        throw new Error('choose() needs at least one answer: `choose({ yes: "Yes", no: "No" })`.');
      const { cancel } = options;
      const back =
        cancel === undefined ? undefined : names ? names.indexOf(String(cancel)) : Number(cancel);
      const index = await map.window(run, (view) => view.choose(texts, back));
      return (names ? names[index] : index) as never;
    },

    story(story, options = {}) {
      const { quests, bag } = rpg;
      return map.window(run, (view) =>
        view.story(story, {
          ...options,
          bind: {
            flag: (name: string) => state.is(name),
            set_flag: (name: string, value: unknown = true) => state.set(name, !!value),
            count: (item: string) => bag.count(item as never),
            give: (item: string, count = 1) => bag.add(item as never, count),
            take: (item: string, count = 1) => bag.take(item as never, count),
            money: () => rpg.money,
            quest: (name: string) => quests.status(name as never),
            start_quest: (name: string) => quests.start(name as never),
            advance_quest: (name: string) => quests.advance(name as never),
            complete_quest: (name: string) => quests.complete(name as never),
            ...options.bind,
          },
        }),
      );
    },

    async give(item, count = 1, { quiet } = {}) {
      run.check();
      const added = rpg.bag.add(item, count);
      if (added > 0) await told(quiet, { type: 'item', item, count: added });
      if (added < count) await told(quiet, { type: 'bag-full', item });
      return added;
    },
    async take(item, count = 1, { quiet } = {}) {
      run.check();
      if (!rpg.bag.take(item, count)) return false;
      await told(quiet, { type: 'lost-item', item, count });
      return true;
    },
    async giveMoney(amount, { quiet } = {}) {
      run.check();
      const before = rpg.money;
      rpg.money += amount;
      await told(quiet, { type: 'money', amount: rpg.money - before });
    },
    async recruit(actor, { quiet, ...options } = {}) {
      run.check();
      const there = rpg.party.find(options.id ?? actor);
      const { id } = rpg.party.join(actor, options);
      if (!there) await told(quiet, { type: 'joined', id });
    },
    async heal({ quiet } = {}) {
      run.check();
      rpg.party.restore();
      await told(quiet, { type: 'restored' });
    },

    flag: (name) => state.is(name),
    setFlag(name, value = true) {
      run.check();
      state.set(name, value);
    },
    count(name, amount = 1) {
      run.check();
      return state.add(name, amount);
    },

    async startQuest(id, { quiet } = {}) {
      run.check();
      if (!rpg.quests.start(id)) return false;
      await told(quiet, quest(id, 'started'));
      return true;
    },
    async advance(id, step, { quiet } = {}) {
      run.check();
      if (!rpg.quests.advance(id, step)) return false;
      await told(
        quiet,
        quest(id, rpg.quests.status(id) === 'completed' ? 'completed' : 'advanced'),
      );
      return true;
    },
    async complete(id, { quiet } = {}) {
      run.check();
      if (!rpg.quests.complete(id)) return false;
      await told(quiet, quest(id, 'completed'));
      return true;
    },
    async fail(id, { quiet } = {}) {
      run.check();
      if (!rpg.quests.fail(id)) return false;
      await told(quiet, quest(id, 'failed'));
      return true;
    },

    async goto(to, spawn, { transition = 'fade' } = {}) {
      run.check();
      if (!to || (to as string) === scene.name) {
        map.cover(run, 1, 150, '#000');
        await context.wait(150);
        map.moveHero(spawn);
        map.cover(run, 0, 150, '#000');
        await context.wait(150);
        return;
      }
      run.leaving = true;
      run.onEnd?.();
      const { hero } = map;
      const facing = hero && facingOfObject(hero);
      const params = { ...(spawn !== undefined && { spawn }), ...(facing && { facing }) };
      try {
        await game.goto(to, params, { transition });
      } catch (error) {
        // The map is still there: the hero must be able to walk on.
        run.leaving = false;
        throw error;
      }
      return new Promise<never>(() => {});
    },

    async move(who: Walker, to: Cell | StepDirection, cells: number = 1) {
      run.check();
      const object = map.walker(run, who);
      const { grid } = map.tilemap;
      const ok = await map.walk(run, object, (walking) => {
        if (typeof to === 'object') return walking.moveTo(to.column, to.row) ? to : undefined;
        const [dx, dy] = STEPS[to];
        const path: Cell[] = [];
        for (let at = walking.cell; path.length < cells; path.push(at)) at = grid.step(at, dx, dy);
        walking.path = path;
        return path.at(-1);
      });
      return ok;
    },

    face(who, towards) {
      run.check();
      const object = map.walker(run, who);
      const { ground, grid } = map.tilemap;
      const cell = ground.cellAt(object.x, object.y);
      if (typeof towards === 'string' && towards in STEPS) {
        setFacing(object, facingOfStep(grid, cell, towards as StepDirection));
        return;
      }
      const other = map.walker(run, towards);
      const { x, y } = other.sceneTransform();
      setFacing(object, facingTowards(grid, cell, object, { x, y }));
    },

    wait(ms) {
      run.check();
      let left = ms;
      return map.until(run, (step) => (left -= step) <= 0);
    },

    async fade(to, { duration = 400, color = '#000' } = {}) {
      run.check();
      map.cover(run, to === 'out' ? 1 : 0, duration, color);
      await context.wait(duration);
    },

    playSound(key) {
      run.check();
      scene.audio.play(key as never);
    },

    async startBattle(enemies, options = {}) {
      run.check();
      const { canLose, view, background, images, speed, enemyHp, summary, ...rules } = options;
      const battle = rpg.createBattle(enemies, { seed: scene.random.int(0, 1e9), ...rules });
      const own = { view, background, images, speed, enemyHp, summary };
      const shown = {
        ...rpg.config.battle,
        ...Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)),
      };
      const result = await map.window(run, () => screens().battle(scene, battle, shown));
      const { levelUps } = rpg.applyBattle(result);
      if (!rpg.party.active.some((m) => m.hp > 0)) {
        const { gameOver } = rpg.config;
        if (!canLose && gameOver !== undefined) await context.goto(gameOver);
        for (const { id } of rpg.party.active) rpg.party.update(id, { hp: 1 });
      }
      for (const levelUp of levelUps) await notice({ type: 'level-up', levelUp });
      return result;
    },
    openShop: (shop) => map.window(run, () => screens().shop(scene, rpg, shop)),
    openMenu: (page) => map.window(run, () => screens().menu(scene, rpg, page)),
    openSave: () => map.window(run, () => screens().save(scene, rpg)),
  };
  return context;
}
