import { NostrCore, PersistentCache } from './core';
import { CredentialManager } from './crypto';
import { getRelayPool } from './relay';
import { EVENT_KINDS, NostrEventSigned } from '../types';
import { referenceFollows } from '../utils/tip';
import { targetOfResponse, directParentId, isQuoteOf } from '../utils/threads';

/**
 * What the people you follow have been taking notice of in the last day.
 *
 * Every like, repost and reply they made in the last twenty-four hours is
 * a vote for the note it was about, and a note is ranked by how many
 * different people voted for it — not by how many votes, which one busy
 * account or a crowd of bots could pile up. An account that follows too
 * few to go by is judged by a known network instead, as the trust score
 * is (see nostr/wot).
 */
export interface TrendingNote {
  event: NostrEventSigned;
  /** How many different people in the network took notice of it */
  people: number;
  likes: number;
  reposts: number;
  replies: number;
}

const WINDOW_S = 24 * 60 * 60;
const KEEP_FOR_MS = 15 * 60 * 1000;
const OWN_NETWORK_FROM = 10;

const keyFor = (pubkey: string) => `trending_${pubkey}`;

type Stored = { at: number; reference: boolean; notes: TrendingNote[] };

let working: Promise<Stored | null> | null = null;

export function cachedTrending(): Stored | null {
  const owner = CredentialManager.getPublicKey();
  if (!owner) return null;
  return PersistentCache.get<Stored>(keyFor(owner)) || null;
}

async function compute(owner: string): Promise<Stored | null> {
  const own = await NostrCore.fetchFollowedAccounts();
  const reference = own.length < OWN_NETWORK_FROM;
  const network = (reference ? await referenceFollows(pk => NostrCore.fetchFollowingList(pk)) : own)
    .filter(pk => pk !== owner);
  if (network.length === 0) return null;

  const since = Math.floor(Date.now() / 1000) - WINDOW_S;
  const activity: NostrEventSigned[] = [];
  for (let i = 0; i < network.length && i < 1500; i += 250) {
    const found = await getRelayPool().fetchEvents([{
      kinds: [EVENT_KINDS.REACTION, EVENT_KINDS.REPOST, EVENT_KINDS.TEXT_NOTE],
      authors: network.slice(i, i + 250),
      since,
      limit: 2000
    }], true).catch(() => [] as NostrEventSigned[]);
    activity.push(...found);
  }

  const tally = new Map<string, { people: Set<string>; likes: number; reposts: number; replies: number }>();
  const seen = new Set<string>();
  for (const event of activity) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    let target: string | null = null;
    let kind: 'likes' | 'reposts' | 'replies';
    if (event.kind === EVENT_KINDS.REACTION) {
      if ((event.content || '').trim() === '-') continue;
      target = targetOfResponse(event);
      kind = 'likes';
    } else if (event.kind === EVENT_KINDS.REPOST) {
      target = targetOfResponse(event);
      kind = 'reposts';
    } else {
      target = directParentId(event);
      if (target && isQuoteOf(event, target)) continue;
      kind = 'replies';
    }
    if (!target) continue;
    const held = tally.get(target) || { people: new Set<string>(), likes: 0, reposts: 0, replies: 0 };
    held.people.add(event.pubkey);
    held[kind] += 1;
    tally.set(target, held);
  }

  // The front-runners, then the notes themselves
  const front = [...tally].sort((a, b) => b[1].people.size - a[1].people.size).slice(0, 30);
  const events = await NostrCore.fetchEventsByIds(front.map(([id]) => id)).catch(() => new Map<string, NostrEventSigned>());
  const notes: TrendingNote[] = [];
  for (const [id, held] of front) {
    const event = events.get(id);
    if (!event || event.kind !== EVENT_KINDS.TEXT_NOTE) continue;
    if (NostrCore.isBlocked(event.pubkey) || NostrCore.looksMachineWritten(event.content)) continue;
    // A note needs at least two people's notice to be trending at all
    if (held.people.size < 2) continue;
    notes.push({ event, people: held.people.size, likes: held.likes, reposts: held.reposts, replies: held.replies });
    if (notes.length >= 8) break;
  }
  const stored: Stored = { at: Date.now(), reference, notes };
  PersistentCache.set(keyFor(owner), stored);
  return stored;
}

/** The trending notes, worked out at most every quarter of an hour */
export async function fetchTrending(force = false): Promise<Stored | null> {
  const owner = CredentialManager.getPublicKey();
  if (!owner) return null;
  const held = cachedTrending();
  if (!force && held && Date.now() - held.at < KEEP_FOR_MS) return held;
  if (!working) working = compute(owner).finally(() => { working = null; });
  return working;
}
