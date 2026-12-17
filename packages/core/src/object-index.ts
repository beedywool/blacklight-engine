import { GameObject } from './objects/game-object';
import { matching, TagSet } from './tags';

type What = string | (abstract new (...args: never[]) => GameObject);

/** Searches kept up to date; a game that makes up names for each search starts over past it. */
const MOST = 32;

/**
 * The objects of a scene by id, and by what `find()` was asked: the answer to a search is kept and
 * updated as objects come and go, so the next one does not look at every object.
 * @internal
 */
export class ObjectIndex {
  private readonly ids = new Map<number, GameObject>();
  /** Two living objects were given the same id: the first in the list answers. */
  private shared = false;
  private readonly answers = new Map<What, GameObject[]>();
  private version = -1;
  /** An object decides by itself what it is (`is()` overridden, its own set of tags). */
  private custom = false;

  constructor(private readonly list: readonly GameObject[]) {}

  /** An object joined the end of the list. */
  add(object: GameObject): void {
    if (this.ids.has(object.id)) this.shared = true;
    else this.ids.set(object.id, object);
    if (object.is !== GameObject.prototype.is || !(object.tags instanceof TagSet))
      this.custom = true;
    for (const [what, found] of this.answers) if (object.is(what as string)) found.push(object);
  }

  /** An object left the list. */
  remove(object: GameObject): void {
    if (this.ids.get(object.id) === object) {
      this.ids.delete(object.id);
      if (this.shared) {
        const other = this.list.find((o) => o.id === object.id);
        if (other) this.ids.set(other.id, other);
      }
    }
    for (const found of this.answers.values()) {
      const at = found.indexOf(object);
      if (at >= 0) found.splice(at, 1);
    }
  }

  /** The list changed order. */
  reset(): void {
    this.answers.clear();
  }

  byId(id: number): GameObject | undefined {
    return this.ids.get(id);
  }

  /** Objects matching `what`, in the order of the list, dying ones included. Not a copy. */
  matching(what: What): readonly GameObject[] {
    if (this.custom) return this.list.filter((o) => o.is(what as string));
    if (this.version !== matching.version) {
      this.version = matching.version;
      this.answers.clear();
    }
    let found = this.answers.get(what);
    if (!found) {
      if (this.answers.size >= MOST) this.answers.clear();
      found = this.list.filter((o) => o.is(what as string));
      this.answers.set(what, found);
    }
    return found;
  }
}
