import { computed, onBeforeUnmount, shallowRef, type ComputedRef } from 'vue';
import { useGame, useScreen } from '@blacklight/ui';
import { rpgOf, type Rpg } from '../../rpg';

/**
 * The RPG of the game inside a screen of your own, with `read` to make values that follow it: they
 * are computed again when the party, the bag, the money, a quest or a switch changes.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * import { useRpg } from '@blacklight/rpg/ui';
 *
 * const { rpg, read } = useRpg();
 * const potions = read(() => rpg.bag.count('potion'));
 * </script>
 * <template><button @click="rpg.bag.use('potion', 'noor')">Potion ×{{ potions }}</button></template>
 * ```
 */
export function useRpg(): {
  /** The RPG of the game. */
  rpg: Rpg;
  /** A computed value that follows `game.state`. */
  read<T>(value: () => T): ComputedRef<T>;
} {
  const rpg = rpgOf(useGame());
  const version = shallowRef(0);
  onBeforeUnmount(rpg.game.state.events.on('change', () => version.value++));
  return {
    rpg,
    read: (value) =>
      computed(() => {
        void version.value;
        return value();
      }),
  };
}

/** Lets a part of a screen go back one step before the screen closes: return `true` when it did. */
export function useBack(back: () => boolean): void {
  useScreen({ onBack: back });
}
