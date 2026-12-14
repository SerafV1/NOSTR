import { useEffect, useState } from 'react';
import { NostrCore, PersistentCache } from './core';
import { CredentialManager } from './crypto';
import { getRelayPool } from './relay';
import { EVENT_KINDS, NostrEventSigned } from '../types';
import { referenceFollows } from '../utils/tip';

/**
 * Below this many follows an account's own network says nothing — a new
 * account, or one like RAZR's that follows nobody, saw 0 beside everyone —
 * so a known network stands in for it, and the badge says so.
 */
const OWN_NETWORK_FROM = 10;

/**
 * Web of trust: how many of the people you follow follow this one.
 *
 * A follower count can be bought — a farm of accounts all following the
 * same list is cheap — but the people you chose to follow cannot be made
 * to follow anyone. So the score is read off their follow lists only: a
 * stranger nobody you know has followed is a 0, someone well known in your
 * corner of nostr is a large number.
 *
 * Worked out once from the follow lists of everyone you follow and kept
 * for half a day.
 */
const KEEP_FOR_MS = 12 * 60 * 60 * 1000;
/** What is kept between visits: the most trusted first, enough to cover anyone met */
const KEEP_AT_MOST = 15000;

/**
 * Kept short: the first twelve hex digits of each key (48 bits — no two
 * people anyone follows will share them) and the count, as one string.
 * Stored whole it was seven hundred kilobytes, in a browser store that
 * RAZR has filled before.
 */
type Stored = { at: number; follows: number; packed: string; reference?: boolean };
const PREFIX = 12;

// Versioned: scores kept before were all 0 for some — worked out before the
// relays were up, or before the known network stood in — and would have
// stood for half a day
const keyFor = (pubkey: string) => `wot3_${pubkey}`;

let scores: Map<string, number> | null = null;
let scoresOwner = '';
/** Whether the scores come from the known network rather than the account's own */
let fromReference = false;
export const wotFromReference = (): boolean => fromReference;
let working: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadStored(owner: string): boolean {
  const stored = PersistentCache.get<Stored>(keyFor(owner));
  if (!stored || Date.now() - stored.at > KEEP_FOR_MS) return false;
  scores = new Map();
  for (const entry of (stored.packed || '').split(',')) {
    const [prefix, count] = entry.split(':');
    if (prefix && count) scores.set(prefix, Number(count));
  }
  scoresOwner = owner;
  fromReference = !!stored.reference;
  return true;
}

async function compute(owner: string): Promise<void> {
  // Asked as the page opens, before any relay is up, every follow list came
  // back empty: the score was 0 for everyone, and kept for half a day
  for (let waited = 0; getRelayPool().getConnectedRelayCount() === 0 && waited < 20000; waited += 500) {
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const own = await NostrCore.fetchFollowedAccounts();
  const reference = own.length < OWN_NETWORK_FROM;
  const follows = reference ? await referenceFollows(pk => NostrCore.fetchFollowingList(pk)) : own;
  const counted = new Map<string, number>();
  // Nobody to judge by — the relays did not answer — is not a score of 0
  if (follows.length === 0) return;
  {
    const latest = new Map<string, NostrEventSigned>();
    for (let i = 0; i < follows.length && i < 1000; i += 150) {
      const lists = await getRelayPool()
        .fetchEvents([{ kinds: [EVENT_KINDS.CONTACTS], authors: follows.slice(i, i + 150) }], true)
        .catch(() => [] as NostrEventSigned[]);
      for (const list of lists) {
        const held = latest.get(list.pubkey);
        if (!held || (held.created_at || 0) < (list.created_at || 0)) latest.set(list.pubkey, list);
      }
    }
    // Nothing came back: an answer about the relays, not about anybody.
    // Nothing is kept, and the next page to ask works it out again.
    if (latest.size === 0) return;
    for (const list of latest.values()) {
      const named = new Set(list.tags.filter(t => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1])).map(t => t[1]));
      for (const pubkey of named) counted.set(pubkey, (counted.get(pubkey) || 0) + 1);
    }
  }
  scores = new Map([...counted].map(([pubkey, count]) => [pubkey.slice(0, PREFIX), count]));
  scoresOwner = owner;
  fromReference = reference;
  const packed = [...scores].sort((a, b) => b[1] - a[1]).slice(0, KEEP_AT_MOST)
    .map(([prefix, count]) => `${prefix}:${count}`).join(',');
  PersistentCache.set(keyFor(owner), { at: Date.now(), follows: follows.length, packed, reference });
  for (const listener of listeners) listener();
}

/** Start working it out, once, if it is not already in hand */
export function ensureWot(): void {
  const owner = CredentialManager.getPublicKey();
  if (!owner) return;
  if (scores && scoresOwner === owner) return;
  if (loadStored(owner)) {
    for (const listener of listeners) listener();
    return;
  }
  if (working) return;
  working = compute(owner).finally(() => { working = null; });
}

/** The score, or null while it is not known yet */
export function wotScore(pubkey: string): number | null {
  const owner = CredentialManager.getPublicKey();
  if (!owner || !scores || scoresOwner !== owner) return null;
  return scores.get(pubkey.slice(0, PREFIX)) || 0;
}

export function useWotScore(pubkey: string): number | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick(t => t + 1);
    listeners.add(listener);
    ensureWot();
    return () => { listeners.delete(listener); };
  }, []);
  return wotScore(pubkey);
}
