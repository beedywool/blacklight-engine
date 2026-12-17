import { Scene, Text } from '@blacklight/core';
import { SaveScreen } from '@blacklight/rpg/ui';
import { rpgFor } from '../../data';

export default class Title extends Scene {
  override create(): void {
    rpgFor(this.game);
    this.spawn(Text, { x: 40, y: 110, text: 'The bell of Low Fen', style: { fontSize: 28 } });
    this.spawn(Text, { x: 40, y: 150, text: 'Enter: new game   X: load', style: { fontSize: 14 } });
  }

  override update(): void {
    if (this.input.pressed('confirm')) void rpgFor(this.game).newGame();
    if (this.input.pressed('action')) this.ui.push(SaveScreen, { mode: 'load' });
  }
}
