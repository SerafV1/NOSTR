import { useEffect, useState } from 'react';
import { NostrCore, PersistentCache } from './core';
import { CredentialManager } from './crypto';
import { getRelayPool } from './relay';
import { EVENT_KINDS, NostrEventSigned } from '../types';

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
type Stored = { at: number; follows: number; packed: string };
const PREFIX = 12;

const keyFor = (pubkey: string) => `wot_${pubkey}`;

let scores: Map<string, number> | null = null;
let scoresOwner = '';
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
  return true;
}

async function compute(owner: string): Promise<void> {
  const follows = await NostrCore.fetchFollowedAccounts();
  const counted = new Map<string, number>();
  if (follows.length > 0) {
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
    for (const list of latest.values()) {
      const named = new Set(list.tags.filter(t => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1])).map(t => t[1]));
      for (const pubkey of named) counted.set(pubkey, (counted.get(pubkey) || 0) + 1);
    }
  }
  scores = new Map([...counted].map(([pubkey, count]) => [pubkey.slice(0, PREFIX), count]));
  scoresOwner = owner;
  const packed = [...scores].sort((a, b) => b[1] - a[1]).slice(0, KEEP_AT_MOST)
    .map(([prefix, count]) => `${prefix}:${count}`).join(',');
  PersistentCache.set(keyFor(owner), { at: Date.now(), follows: follows.length, packed });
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
