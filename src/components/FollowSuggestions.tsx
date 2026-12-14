import React, { useEffect, useState } from 'react';
import { NostrCore, EventCache, PersistentCache } from '../nostr/core';
import { getRelayPool } from '../nostr/relay';
import { looksLikeBot } from '../nostr/botMute';
import { EVENT_KINDS, NostrEventSigned, UserProfile } from '../types';
import { TIP_PUBKEY } from '../utils/tip';
import FollowButton from './FollowButton';
import Pic from './Pic';
import EmojiText from './EmojiText';

/** Whoever writes RAZR: whose follows seed the ranking while RAZR's own list is empty */
const DEV_PUBKEY = '5eb2c642d40a58795422121625be7fbe47e8901485a1a8bc01e1907b8aea0a9b';

const CACHE_KEY = 'follow_suggestions';
const CACHE_FOR_MS = 24 * 60 * 60 * 1000;

/**
 * The most followed, among people who know nostr.
 *
 * Counting follows across whatever contact lists a relay hands over is a
 * count that is easy to buy: measured, the top of two hundred recent lists
 * was a farm of forty-two identical lists, and accounts bridged from
 * Bluesky. Follow packs were no better as a start — the largest three were
 * a Japanese pack, a list of scammers and a devotional one.
 *
 * So the count is taken among the people a known account follows — RAZR's,
 * or while that is empty its author's: each of their follow lists is one
 * vote for everyone in it. Measured from thirty-four such lists, the top
 * was ODELL, Vitor Pamplona, Gigi, jack, Lyn Alden, fiatjaf, calle.
 */
async function rankPopular(): Promise<string[]> {
  const cached = PersistentCache.get<{ at: number; pubkeys: string[] }>(CACHE_KEY);
  if (cached && Date.now() - cached.at < CACHE_FOR_MS && cached.pubkeys.length > 0) return cached.pubkeys;

  let seeds = await NostrCore.fetchFollowingList(TIP_PUBKEY).catch(() => [] as string[]);
  if (seeds.length === 0) seeds = await NostrCore.fetchFollowingList(DEV_PUBKEY).catch(() => [] as string[]);
  if (seeds.length === 0) return [];

  const lists: NostrEventSigned[] = await getRelayPool()
    .fetchEvents([{ kinds: [EVENT_KINDS.CONTACTS], authors: seeds.slice(0, 100) }], true)
    .catch(() => []);
  const latest = new Map<string, NostrEventSigned>();
  for (const list of lists) {
    const held = latest.get(list.pubkey);
    if (!held || (held.created_at || 0) < (list.created_at || 0)) latest.set(list.pubkey, list);
  }
  const votes = new Map<string, number>();
  for (const list of latest.values()) {
    const named = new Set(list.tags.filter(t => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1])).map(t => t[1]));
    for (const pubkey of named) votes.set(pubkey, (votes.get(pubkey) || 0) + 1);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]).map(([pubkey]) => pubkey).slice(0, 80);
  if (ranked.length > 0) PersistentCache.set(CACHE_KEY, { at: Date.now(), pubkeys: ranked });
  return ranked;
}

/**
 * Who to follow, for an account that follows nobody yet.
 *
 * The home feed is the people you follow and nobody else. It used to fall
 * back to the global feed when that was nobody, and a new account's first
 * look at nostr was machines talking: base64, automation reports, link
 * spam. This is what stands there instead.
 *
 * The suggestions are whoever the RAZR account follows — a list kept by
 * hand, from any client — and, while that is empty, the largest follow
 * pack the relays hold.
 */
const FollowSuggestions: React.FC<{
  onDone: () => void;
  onBrowseGlobal: () => void;
  onNavigateToProfile: (pubkey: string) => void;
}> = ({ onDone, onBrowseGlobal, onNavigateToProfile }) => {
  const [people, setPeople] = useState<UserProfile[] | null>(null);
  const [following, setFollowing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pubkeys = await rankPopular();
      const found = await NostrCore.fetchProfiles(pubkeys);
      if (cancelled) return;
      // People only: a name or a picture, and not a bot or a feed reader
      const shown = pubkeys
        .map(pk => found.get(pk) || EventCache.getProfile(pk))
        .filter((p): p is UserProfile =>
          !!p && !!(p.name || p.display_name || p.picture)
          && !looksLikeBot(p, false)
          && !/\(RSS Feed\)/i.test(`${p.name || ''} ${p.display_name || ''}`))
        .slice(0, 30);
      setPeople(shown);
    })();
    return () => { cancelled = true; };
  }, []);

  const followAll = async () => {
    if (!people?.length) return;
    setFollowing(true);
    setError('');
    try {
      await NostrCore.restoreFollows(people.map(p => p.pubkey));
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The follow list could not be saved');
    } finally {
      setFollowing(false);
    }
  };

  return (
    <div className="follow-suggestions">
      <h3>Your home feed is the people you follow</h3>
      <p className="follow-suggestions-lead">
        You don't follow anyone yet. Start with a few of these, then show your feed.
      </p>

      {people === null ? (
        <div className="loading">Finding people to follow…</div>
      ) : people.length === 0 ? (
        <p className="follow-suggestions-lead">No suggestions found right now.</p>
      ) : (
        <>
          <div className="follow-suggestions-source">Most followed on nostr</div>
          <div className="follow-suggestions-list">
            {people.map(person => {
              const name = person.display_name || person.name || '';
              return (
                <div key={person.pubkey} className="follow-suggestion">
                  <button type="button" className="follow-suggestion-who" onClick={() => onNavigateToProfile(person.pubkey)}>
                    {person.picture
                      ? <Pic src={person.picture} className="follow-suggestion-avatar" width={44} height={44} />
                      : <span className="follow-suggestion-avatar placeholder">{name.charAt(0).toUpperCase()}</span>}
                    <span className="follow-suggestion-text">
                      <strong><EmojiText text={name} emojis={person.emojis} /></strong>
                      {person.about && <span className="follow-suggestion-about">{person.about.replace(/\s+/g, ' ').slice(0, 110)}</span>}
                    </span>
                  </button>
                  <FollowButton pubkey={person.pubkey} />
                </div>
              );
            })}
          </div>
        </>
      )}

      {error && <p className="follow-suggestions-error">{error}</p>}
      <div className="follow-suggestions-actions">
        {people && people.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={followAll} disabled={following}>
            {following ? 'Following…' : `Follow all ${people.length}`}
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={onDone}>Show my feed</button>
        <button type="button" className="link-button" onClick={onBrowseGlobal}>or browse the global feed</button>
      </div>
    </div>
  );
};

export default FollowSuggestions;
