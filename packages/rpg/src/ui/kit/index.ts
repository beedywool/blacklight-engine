export { rpgScreens } from './screens';
export { RPG_MESSAGES } from './messages';
export { useRpg } from './use-rpg';
/**
 * The journal alone, for a game that opens it with its own button. It is also a page of
 * {@link PartyMenu}.
 *
 * @example
 * ```ts
 * import { JournalScreen } from '@blacklight/rpg/ui';
 *
 * if (this.input.pressed('tabLeft')) this.ui.push(JournalScreen);
 * ```
 */
export { default as JournalScreen } from './JournalScreen.vue';
/**
 * The party menu: items, equipment, party, journal and save, one page each. `page` is the one it
 * opens at. Maps open it by themselves.
 *
 * @example
 * ```ts
 * import { PartyMenu } from '@blacklight/rpg/ui';
 *
 * this.ui.push(PartyMenu, { page: 'equipment' });
 * ```
 */
export { default as PartyMenu } from './PartyMenu.vue';
/**
 * The save slots, with picture, place, party and date. `mode` is `'save'` or `'load'`; a loaded
 * save goes to the map it was made on.
 *
 * @example
 * ```ts
 * import { SaveScreen } from '@blacklight/rpg/ui';
 *
 * this.ui.push(SaveScreen, { mode: 'load' });
 * ```
 */
export { default as SaveScreen } from './SaveScreen.vue';
/**
 * A shop of the config, to buy and sell. Scripts open it with `openShop`.
 *
 * @example
 * ```ts
 * import { ShopScreen } from '@blacklight/rpg/ui';
 *
 * this.ui.push(ShopScreen, { shop: 'smithy' });
 * ```
 */
export { default as ShopScreen } from './ShopScreen.vue';
