import type { PartyMember, RpgData, Stats, UseDefinition } from '../model/index';

/** What using an item did to a member. */
export interface UseOutcome {
  /** The member. */
  id: string;
  /** Hit points gained. */
  hp: number;
  /** Magic points gained. */
  mp: number;
  /** Statuses it no longer has. */
  cured: string[];
}

/**
 * Applies what an item does outside a battle: heal, cure, revive, and statuses that last after
 * battles. Returns the member changed, or `undefined` when it would change nothing. Damage and
 * healing from a `power` need a battle and do nothing here.
 */
export function applyUse(
  data: RpgData,
  use: UseDefinition,
  member: PartyMember,
  stats: Stats,
): PartyMember | undefined {
  const next = { ...member, statuses: [...member.statuses] };
  const { maxHp, maxMp = 0 } = stats;
  for (const effect of use.effects) {
    if (effect.type === 'revive' && next.hp <= 0)
      next.hp = Math.max(1, Math.floor((maxHp * effect.percent) / 100));
    if (next.hp <= 0) continue;
    if (effect.type === 'heal') {
      const mp = effect.resource === 'mp';
      const max = mp ? maxMp : maxHp;
      const gain = (effect.amount ?? 0) + Math.floor((max * (effect.percent ?? 0)) / 100);
      if (mp) next.mp = Math.min(max, next.mp + gain);
      else next.hp = Math.min(max, next.hp + gain);
    } else if (effect.type === 'cure') {
      const all = effect.statuses;
      next.statuses = next.statuses.filter(({ status }) =>
        all ? !all.includes(status) : (data.statuses[status]?.kind ?? 'ailment') !== 'ailment',
      );
    } else if (effect.type === 'status' && data.statuses[effect.status]?.persists) {
      const turns = effect.duration ?? data.statuses[effect.status]!.duration;
      if (!next.statuses.some((s) => s.status === effect.status))
        next.statuses.push({ status: effect.status, ...(turns !== undefined && { turns }) });
    }
  }
  const same =
    next.hp === member.hp &&
    next.mp === member.mp &&
    next.statuses.length === member.statuses.length;
  return same ? undefined : next;
}
