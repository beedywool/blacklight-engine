/**
 * Changes whenever what `GameObject.is()` answers may have changed for an object already in a scene:
 * a tag, the name of a class, a class changed by hot reload.
 * @internal
 */
export const matching = { version: 0 };

/** Tags of an object. Scenes keep the answers of `find()` until one changes. */
export class TagSet extends Set<string> {
  /** The tags an object starts with: no scene knows it yet. */
  start(tags: Iterable<string>): void {
    for (const tag of tags) super.add(tag);
  }

  override add(tag: string): this {
    if (!this.has(tag)) matching.version++;
    return super.add(tag);
  }

  override delete(tag: string): boolean {
    const had = super.delete(tag);
    if (had) matching.version++;
    return had;
  }

  override clear(): void {
    if (this.size > 0) matching.version++;
    super.clear();
  }
}
