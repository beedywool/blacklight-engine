import type { BotSeat, PartyAttributes } from '@blacklight/net/protocol';
import type { Mode } from './config';
import type { Candidate } from './rules';

/** A party waiting in a queue. */
export interface Ticket {
  /** Who they are, for the opponents met recently. */
  player: string;
  /** Players who stay together. */
  party: number;
  rating: number;
  /** Regions it can play in, with the latency in ms. */
  regions: ReadonlyMap<string, number>;
  /** Roles each player accepts. */
  roles: readonly (readonly string[])[] | undefined;
  attributes: PartyAttributes;
  /** When it entered the queue first, in ms. */
  since: number;
  /** Before everybody, after a match somebody else broke. */
  front: boolean;
}

/** Parties put together, and where they play. */
export interface Group<T extends Ticket> {
  tickets: T[];
  region: string;
  players: number;
  bots: BotSeat[];
  /** Team of each player of each ticket. */
  teams: number[][] | undefined;
  roles: string[][] | undefined;
  candidate: Candidate;
}

/** What a round of matching needs to know. */
export interface Round {
  mode: Mode;
  name: string;
  now: number;
  /** Times two players met recently. */
  met?: (a: string, b: string) => number;
  /** Told when the developer's rule throws; the match is then refused. */
  onRuleError?: (error: unknown) => void;
}

// Bounds of the search for one party: a long queue stays cheap, and the best of some hundred
// possible matches is as good as the best of them all.
const LOOKED_AT = 1000;
const CANDIDATES = 48;
const TRIES = 600;
const EVALUATED = 32;
const SEATINGS = 400;

const waitOf = (ticket: Ticket, now: number) => (now - ticket.since) / 1000;

/** Limits of one party after its wait. */
interface Limits {
  skill: number;
  latency: number;
  balance: number;
  difference: number;
}

/** Can the party play in this region now? */
function plays(ticket: Ticket, limits: Limits, mode: Mode, region: string): boolean {
  const latency = ticket.regions.get(region);
  if (latency === undefined || latency > mode.maxLatency || !mode.regions.includes(region))
    return false;
  return latency <= Math.max(limits.latency, closest(ticket, mode));
}

function closest(ticket: Ticket, mode: Mode): number {
  let best = Infinity;
  for (const [region, latency] of ticket.regions)
    if (latency < best && mode.regions.includes(region)) best = latency;
  return best;
}

/**
 * Makes the matches the waiting parties allow, longest wait first. For each party, the possible
 * matches around its rating are compared and the best one is taken.
 */
export function makeGroups<T extends Ticket>(tickets: readonly T[], round: Round): Group<T>[] {
  return new Matcher(tickets, round).run();
}

class Matcher<T extends Ticket> {
  private readonly mode: Mode;
  private readonly limits = new Map<T, Limits>();
  private readonly taken = new Set<T>();

  constructor(
    private readonly tickets: readonly T[],
    private readonly round: Round,
  ) {
    const { mode, now } = round;
    this.mode = mode;
    for (const ticket of tickets) {
      const waited = waitOf(ticket, now);
      this.limits.set(ticket, {
        skill: mode.skill?.(waited) ?? Infinity,
        latency: mode.latency(waited),
        balance: mode.balance(waited),
        difference: mode.party.difference(waited),
      });
    }
  }

  run(): Group<T>[] {
    const { mode, now } = this.round;
    const order = [...this.tickets].sort(
      (a, b) => Number(b.front) - Number(a.front) || a.since - b.since,
    );
    // Without skill, the others are looked at by their wait.
    const list = mode.skill ? [...this.tickets].sort((a, b) => a.rating - b.rating) : order;
    const index = new Map(list.map((ticket, i) => [ticket, i]));
    const groups: Group<T>[] = [];
    for (const first of order) {
      if (this.taken.has(first)) continue;
      const { then, after } = mode.tooFew;
      const enough = then !== 'wait' && waitOf(first, now) >= after ? mode.min : mode.players;
      const group = this.best(first, this.around(list, index.get(first)!, first), enough);
      if (!group) continue;
      for (const ticket of group.tickets) this.taken.add(ticket);
      groups.push(group);
    }
    return groups;
  }

  /** May the two be in one match, before looking at the whole? */
  private suits(a: T, b: T): boolean {
    const la = this.limits.get(a)!;
    const lb = this.limits.get(b)!;
    if (this.mode.skill && Math.abs(a.rating - b.rating) > Math.min(la.skill, lb.skill))
      return false;
    for (const region of a.regions.keys())
      if (plays(a, la, this.mode, region) && plays(b, lb, this.mode, region)) return true;
    return false;
  }

  /** Suitable parties around position `at`, the closest first. */
  private around(list: readonly T[], at: number, first: T): T[] {
    const out: T[] = [];
    const bySkill = this.mode.skill !== undefined;
    const reach = this.limits.get(first)!.skill;
    const gap = (i: number) =>
      i < 0 || i >= list.length ? Infinity : bySkill ? Math.abs(list[i]!.rating - first.rating) : i;
    let low = at - 1;
    let high = at + 1;
    for (let looked = 0; looked < LOOKED_AT && out.length < CANDIDATES; looked++) {
      const below = gap(low);
      const above = gap(high);
      if (below === Infinity && above === Infinity) break;
      if (bySkill && Math.min(below, above) > reach) break;
      const next = list[below <= above ? low-- : high++]!;
      if (!this.taken.has(next) && this.suits(first, next)) out.push(next);
    }
    return out;
  }

  /** The best match with `first`: a full one, else the largest with `enough` players. */
  private best(first: T, near: readonly T[], enough: number): Group<T> | undefined {
    const { players } = this.mode;
    let found: Group<T> | undefined;
    let tries = 0;
    let evaluated = 0;
    const search = (group: T[], size: number, from: number): void => {
      if (size >= enough && size >= (found?.players ?? 0) && evaluated < EVALUATED) {
        // Only full matches use up the budget: smaller ones are on the way to them.
        if (size === players) evaluated++;
        const made = this.evaluate(group, size);
        const better =
          made && (!found || size > found.players || made.candidate.score > found.candidate.score);
        if (better) found = made;
      }
      if (size === players) return;
      for (let i = from; i < near.length && tries < TRIES && evaluated < EVALUATED; i++) {
        const next = near[i]!;
        if (size + next.party > players) continue;
        if (!group.every((member) => this.suits(member, next))) continue;
        tries++;
        group.push(next);
        search(group, size + next.party, i + 1);
        group.pop();
      }
    };
    search([first], first.party, 0);
    return found;
  }

  private evaluate(tickets: readonly T[], players: number): Group<T> | undefined {
    const { mode, now, name, met } = this.round;
    const seats = mode.players - players;
    const bots = mode.tooFew.then === 'bots' ? seats : 0;
    if (tickets.length < 2 && bots === 0) return undefined;
    const place = this.region(tickets);
    if (!place) return undefined;
    const limits = tickets.map((ticket) => this.limits.get(ticket)!);
    const seating = seat(tickets, mode, {
      balance: Math.min(...limits.map((l) => l.balance)),
      difference: Math.min(...limits.map((l) => l.difference)),
      bots: bots > 0,
      ...(met && mode.recent.opponents !== 'ignore' && { met }),
    });
    if (!seating) return undefined;
    const ratings = tickets.map((ticket) => ticket.rating);
    const skillGap = Math.max(...ratings) - Math.min(...ratings);
    const waited = tickets.map((ticket) => waitOf(ticket, now));
    const { weights } = mode;
    const score =
      weights.wait * (waited.reduce((a, b) => a + b, 0) / 60) -
      (mode.skill ? (weights.skill * skillGap) / 100 : 0) -
      (weights.latency * place.latency) / 100 -
      seating.cost;
    const candidate: Candidate = {
      mode: name,
      region: place.region,
      parties: tickets.map((ticket, i) => ({
        players: ticket.party,
        rating: ticket.rating,
        waited: waited[i]!,
        latency: ticket.regions.get(place.region)!,
        attributes: ticket.attributes,
        teams: seating.teams?.[i],
      })),
      bots,
      skillGap,
      balance: seating.balance,
      latency: place.latency,
      score,
    };
    const final = this.judge(candidate);
    if (final === undefined) return undefined;
    return {
      tickets: [...tickets],
      region: place.region,
      players,
      teams: seating.teams,
      roles: seating.roles,
      bots: bots > 0 ? (seating.free ?? Array.from({ length: bots }, () => ({}))) : [],
      candidate: { ...candidate, score: final },
    };
  }

  private judge(candidate: Candidate): number | undefined {
    const { rule } = this.mode;
    if (!rule) return candidate.score;
    try {
      const answer = rule(candidate);
      if (typeof answer === 'number' && !Number.isNaN(answer)) return answer;
      return answer === true ? candidate.score : undefined;
    } catch (error) {
      this.round.onRuleError?.(error);
      return undefined;
    }
  }

  /** The region everybody can play in with the lowest latency for the worst placed. */
  private region(tickets: readonly T[]): { region: string; latency: number } | undefined {
    let best: { region: string; latency: number; sum: number } | undefined;
    for (const region of tickets[0]!.regions.keys()) {
      if (!tickets.every((t) => plays(t, this.limits.get(t)!, this.mode, region))) continue;
      const all = tickets.map((t) => t.regions.get(region)!);
      const latency = Math.max(...all);
      const sum = all.reduce((a, b) => a + b, 0);
      if (!best || latency < best.latency || (latency === best.latency && sum < best.sum))
        best = { region, latency, sum };
    }
    return best;
  }
}

interface Seating {
  teams: number[][] | undefined;
  roles: string[][] | undefined;
  /** Seats nobody has, in a mode with teams. */
  free: BotSeat[] | undefined;
  balance: number;
  cost: number;
}

interface SeatLimits {
  balance: number;
  difference: number;
  bots: boolean;
  met?: (a: string, b: string) => number;
}

/** Puts the parties in teams: the cheapest way within the limits, `undefined` when there is none. */
export function seat(
  tickets: readonly Ticket[],
  mode: Mode,
  limits: SeatLimits,
): Seating | undefined {
  const { weights, teams: sizes } = mode;
  const sign = mode.recent.opponents === 'prefer' ? -1 : 1;
  const meetings = (apart: (a: number, b: number) => boolean) => {
    let count = 0;
    if (!limits.met) return 0;
    for (let a = 0; a < tickets.length; a++)
      for (let b = a + 1; b < tickets.length; b++)
        if (apart(a, b)) count += limits.met(tickets[a]!.player, tickets[b]!.player);
    return count * sign;
  };
  if (!sizes) {
    const parties = tickets.map((t) => t.party);
    const difference = Math.max(...parties) - Math.min(...parties);
    if (difference > limits.difference) return undefined;
    const cost = weights.party * difference + weights.recent * meetings(() => true);
    return { teams: undefined, roles: undefined, free: undefined, balance: 0, cost };
  }

  // What is placed at once: a party, or each of its players when it may be split.
  const units = tickets.flatMap((ticket, i) =>
    mode.party.together === 'team'
      ? [{ ticket: i, players: ticket.party }]
      : Array.from({ length: ticket.party }, () => ({ ticket: i, players: 1 })),
  );
  const order = units.map((_, i) => i).sort((a, b) => units[b]!.players - units[a]!.players);
  const left = [...sizes];
  const at = units.map(() => -1);
  let tried = 0;
  let best: Seating | undefined;

  const judge = () => {
    tried++;
    // Runs for each arrangement: plain loops, no array of its own.
    let fewest = Infinity;
    let most = 0;
    let low = Infinity;
    let high = -Infinity;
    let smallest = Infinity;
    let largest = 0;
    for (let team = 0; team < sizes.length; team++) {
      let count = 0;
      let sum = 0;
      let party = 0;
      for (let u = 0; u < units.length; u++) {
        if (at[u] !== team) continue;
        const { players, ticket } = units[u]!;
        count += players;
        sum += players * tickets[ticket]!.rating;
        party = Math.max(party, tickets[ticket]!.party);
      }
      // Fewer players without bots: no empty team, and no team much shorter than another.
      if (count === 0 && !limits.bots) return;
      fewest = Math.min(fewest, sizes[team]! - count);
      most = Math.max(most, sizes[team]! - count);
      if (count === 0) continue;
      low = Math.min(low, sum / count);
      high = Math.max(high, sum / count);
      smallest = Math.min(smallest, party);
      largest = Math.max(largest, party);
    }
    if (!limits.bots && most - fewest > 1) return;
    const balance = mode.skill ? high - low : 0;
    if (balance > limits.balance) return;
    const difference = largest - smallest;
    if (difference > limits.difference) return;
    const teamOf = (ticket: number) => at[units.findIndex((u) => u.ticket === ticket)];
    const cost =
      (weights.balance * balance) / 100 +
      weights.party * difference +
      weights.recent * meetings((a, b) => teamOf(a) !== teamOf(b));
    if (best && cost >= best.cost) return;
    const teams = tickets.map((ticket, i) => {
      const own = units.flatMap((u, n) => (u.ticket === i ? [at[n]!] : []));
      return mode.party.together === 'team' ? Array<number>(ticket.party).fill(own[0]!) : own;
    });
    const cast = mode.roles && castRoles(tickets, teams, mode.roles, sizes.length);
    if (mode.roles && !cast) return;
    // What `place` has not filled.
    const free: BotSeat[] = left.flatMap((n, team) =>
      Array.from({ length: n }, (_, i) => {
        const role = cast?.left[team]![i];
        return role === undefined ? { team } : { team, role };
      }),
    );
    best = { teams, roles: cast?.roles, free, balance, cost };
  };
  const place = (n: number): void => {
    if (tried >= SEATINGS) return;
    if (n === order.length) return judge();
    const unit = order[n]!;
    const { players } = units[unit]!;
    const same = new Set<number>();
    for (let team = 0; team < sizes.length; team++) {
      if (left[team]! < players) continue;
      // Two empty teams of one size are the same choice.
      if (left[team] === sizes[team]) {
        if (same.has(sizes[team]!)) continue;
        same.add(sizes[team]!);
      }
      left[team]! -= players;
      at[unit] = team;
      place(n + 1);
      left[team]! += players;
    }
    at[unit] = -1;
  };
  place(0);
  return best;
}

/** Gives every player a role they accept, within what each team needs. */
function castRoles(
  tickets: readonly Ticket[],
  teams: readonly number[][],
  needed: readonly [string, number][],
  count: number,
): { roles: string[][]; left: string[][] } | undefined {
  const open = Array.from({ length: count }, () => new Map(needed));
  const roles = tickets.map((ticket) => Array<string>(ticket.party).fill(''));
  // The choosiest first: fewer dead ends.
  const players = tickets
    .flatMap((ticket, t) =>
      Array.from({ length: ticket.party }, (_, p) => ({
        t,
        p,
        accepts: ticket.roles?.[p] ?? needed.map(([role]) => role),
      })),
    )
    .sort((a, b) => a.accepts.length - b.accepts.length);
  const give = (n: number): boolean => {
    const player = players[n];
    if (!player) return true;
    const team = open[teams[player.t]![player.p]!]!;
    for (const role of player.accepts) {
      const left = team.get(role) ?? 0;
      if (left === 0) continue;
      team.set(role, left - 1);
      roles[player.t]![player.p] = role;
      if (give(n + 1)) return true;
      team.set(role, left);
    }
    return false;
  };
  if (!give(0)) return undefined;
  const left = open.map((team) => [...team].flatMap(([role, n]) => Array<string>(n).fill(role)));
  return { roles, left };
}
