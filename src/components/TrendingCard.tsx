import React, { useEffect, useState } from 'react';
import { NostrCore, EventCache } from '../nostr/core';
import { TrendingNote, cachedTrending, fetchTrending } from '../nostr/trending';
import { UserProfile } from '../types';
import { formatAddress } from '../utils/helpers';
import { t, tn } from '../i18n';
import Pic from './Pic';
import EmojiText from './EmojiText';
import WotBadge from './WotBadge';
import { customEmojiMap } from '../utils/customEmoji';

/** A note's text as one short line: no links, no references */
const snippet = (content: string): string =>
  content
    .replace(/nostr:[a-z0-9]+/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

/**
 * What the people you follow have taken notice of in the last day (see
 * nostr/trending), beside the feed.
 */
const TrendingCard: React.FC<{
  relaysConnected: boolean;
  onNavigateToNote: (id: string) => void;
}> = ({ relaysConnected, onNavigateToNote }) => {
  const [state, setState] = useState(() => cachedTrending());
  const [loading, setLoading] = useState(!state);
  const [profiles, setProfiles] = useState<Map<string, UserProfile>>(new Map());

  useEffect(() => {
    if (!relaysConnected) return;
    let dropped = false;
    const load = () => fetchTrending().then(found => {
      if (dropped) return;
      setState(found);
      setLoading(false);
    }).catch(() => { if (!dropped) setLoading(false); });
    load();
    const again = setInterval(load, 15 * 60 * 1000);
    return () => { dropped = true; clearInterval(again); };
  }, [relaysConnected]);

  const notes: TrendingNote[] = state?.notes || [];
  useEffect(() => {
    if (notes.length === 0) return;
    const authors = notes.map(n => n.event.pubkey);
    setProfiles(new Map(authors.map(pk => [pk, EventCache.getProfile(pk)]).filter(([, p]) => p) as [string, UserProfile][]));
    NostrCore.fetchProfiles(authors).then(found => setProfiles(prev => new Map([...prev, ...found])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.at]);

  return (
    <div className="sidebar-card trending-card">
      <h3>{t('Trending in your network')}</h3>
      <p className="trending-sub">
        {state?.reference ? t('Among well-known nostr users, last 24 hours') : t('Last 24 hours')}
      </p>
      {loading && notes.length === 0 ? (
        <p className="trending-empty">{t('Reading your network…')}</p>
      ) : notes.length === 0 ? (
        <p className="trending-empty">{t('Nothing has caught on in your network today yet.')}</p>
      ) : (
        <ol className="trending-list">
          {notes.map(note => {
            const profile = profiles.get(note.event.pubkey);
            const name = profile?.display_name || profile?.name || formatAddress(note.event.pubkey);
            const text = snippet(note.event.content);
            return (
              <li key={note.event.id}>
                <button type="button" className="trending-item" onClick={() => onNavigateToNote(note.event.id)}>
                  <span className="trending-who">
                    {profile?.picture
                      ? <Pic src={profile.picture} className="trending-avatar" width={20} height={20} />
                      : <span className="trending-avatar placeholder">{name.charAt(0).toUpperCase()}</span>}
                    <span className="trending-name"><EmojiText text={name} emojis={profile?.emojis} /></span>
                    <WotBadge pubkey={note.event.pubkey} />
                  </span>
                  {/* Custom emoji (NIP-30) drawn as the pictures they are, as in the
                      feed — written out plain they were a bare :shortcode: */}
                  {text && <EmojiText text={text} emojis={customEmojiMap(note.event.tags)} className="trending-text" />}
                  <span className="trending-stats">
                    <span title={state?.reference ? t('Well-known nostr users who took notice of it') : t('People you follow who took notice of it')}>
                      {tn('{count} person', '{count} people', note.people)}
                    </span>
                    {note.likes > 0 && <span>❤ {note.likes}</span>}
                    {note.reposts > 0 && <span>🔁 {note.reposts}</span>}
                    {note.replies > 0 && <span>💬 {note.replies}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

export default TrendingCard;
