import React, { useState, useEffect, useRef } from 'react';
import { UserProfile, NostrEventSigned, NostrFilter, EVENT_KINDS } from '../types';
import { NostrCore, EventCache, PersistentCache, ZapActivity } from '../nostr/core';
import { NostrCrypto } from '../nostr/crypto';
import { formatAddress, formatDate, copyToClipboard, describeWebsite } from '../utils/helpers';
import { NO_CONTACT_LIST_PROMPT } from '../utils/followPrompt';
import { extractImageUrls, extractVideoUrls, extractEmbeds } from '../utils/media';
import EventCard from './EventCard';
import RichText from './RichText';
import QuotedNoteCard from './QuotedNoteCard';
import EditProfileForm from './EditProfileForm';
import ZapButton from './ZapButton';
import Nip05Handle from './Nip05Handle';
import WotBadge from './WotBadge';
import EmojiText from './EmojiText';
import ProfileHoverCard from './ProfileHoverCard';
import Thumbnail from './Thumbnail';
import { ZapIcon, MessageIcon, CopyIcon, CheckIcon, BitcoinIcon, MoneroIcon } from './Icons';
import { paymentTargets, shortAddress } from '../utils/paymentTargets';
import Pic from './Pic';
import UploadedMedia from './UploadedMedia';
import { usePageMeta } from '../hooks/usePageMeta';
import { t } from '../i18n';

interface MediaThumbnail {
  noteId: string;
  type: 'image' | 'video' | 'embed';
  url: string;
}

const firstMediaThumbnail = (note: NostrEventSigned): MediaThumbnail | null => {
  const images = extractImageUrls(note.content);
  if (images.length > 0) return { noteId: note.id, type: 'image', url: images[0] };
  // Only players that expose a poster from the URL alone can fill a grid
  // cell — an audio widget has nothing to show here
  const withThumbnail = extractEmbeds(note.content).find(embed => embed.thumbnail);
  if (withThumbnail) {
    return { noteId: note.id, type: 'embed', url: withThumbnail.thumbnail! };
  }
  const videos = extractVideoUrls(note.content);
  if (videos.length > 0) return { noteId: note.id, type: 'video', url: videos[0] };
  return null;
};

// Same reasoning as the home feed: visibilitychange only fires if you leave
// the tab and come back, so a stream that dies while you're watching would
// stay dead. Re-check on a timer as well.
const LIVE_RESUBSCRIBE_MS = 3 * 60 * 1000;

const formatSats = (sats: number): string => {
  if (sats >= 1_000_000) return `${(sats / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (sats >= 1_000) return `${(sats / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(sats);
};

interface ProfilePageProps {
  pubkey: string;
  isOwnProfile: boolean;
  relaysConnected: boolean;
  onNavigateToProfile: (pubkey: string) => void;
  onNavigateToNote?: (noteId: string) => void;
  onNavigateToTopic?: (topic: string) => void;
  onNavigateToMessages?: (pubkey: string) => void;
}

const ProfilePage: React.FC<ProfilePageProps> = ({
  pubkey,
  isOwnProfile,
  relaysConnected,
  onNavigateToProfile,
  onNavigateToNote,
  onNavigateToTopic,
  onNavigateToMessages
}) => {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  // The name this page is of, in the tab and in a search result
  usePageMeta({ title: profile?.display_name || profile?.name, description: profile?.about });
  const [notes, setNotes] = useState<NostrEventSigned[]>([]);
  const [reposts, setReposts] = useState<{ repost: NostrEventSigned; original: NostrEventSigned }[]>([]);
  const [loading, setLoading] = useState(true);
  // Reading back through what this person wrote. Fifty notes was everything
  // a profile ever showed, which for anyone busy is a few days.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reachedEnd, setReachedEnd] = useState(false);
  const loadingOlderRef = useRef(false);
  const emptyRunsRef = useRef(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [contentTab, setContentTab] = useState<'posts' | 'articles' | 'replies' | 'media' | 'uploads' | 'zaps' | 'bookmarks' | 'following' | 'followers'>('posts');
  // Long-form articles (NIP-23), fetched when the tab is first opened
  const [articles, setArticles] = useState<NostrEventSigned[]>([]);
  const [articlesLoaded, setArticlesLoaded] = useState(false);
  // Only your own list is worth a tab: a bookmark list is published publicly,
  // but it is a list of what you meant to come back to
  const [bookmarks, setBookmarks] = useState<NostrEventSigned[]>([]);
  const [bookmarksLoaded, setBookmarksLoaded] = useState(false);
  // Seeded from the follow list kept locally, so the button reads right at
  // once instead of after a relay answers — the relays are still asked below
  const [isFollowing, setIsFollowing] = useState<boolean | null>(
    () => NostrCore.followsFromCache(pubkey)
  );
  const [followLoading, setFollowLoading] = useState(false);
  const [isBlocked, setIsBlocked] = useState(() => NostrCore.isBlocked(pubkey));
  const [blockLoading, setBlockLoading] = useState(false);
  const [npubCopied, setNpubCopied] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  // NIP-A3: how this person says they can be paid, in an event of its own
  const [paytoEvent, setPaytoEvent] = useState<NostrEventSigned | null>(null);
  // The following list doubles as the count in the header, so the Following
  // tab needs no second lookup. Followers are only fetched when that tab is
  // opened — it's a scan across every contact list the relays have indexed
  const [followingList, setFollowingList] = useState<string[] | null>(null);
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  // What the relays say the totals are (NIP-45), rather than how much of it
  // this page has managed to fetch. Null while unasked or unanswered.
  const [noteTotal, setNoteTotal] = useState<number | null>(null);
  const [followersList, setFollowersList] = useState<string[] | null>(null);
  const [followersCapped, setFollowersCapped] = useState(false);
  const [peopleProfiles, setPeopleProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [joinedDate, setJoinedDate] = useState<string | null>(null);
  const [zapActivity, setZapActivity] = useState<ZapActivity[]>([]);
  const [zapActivityLoaded, setZapActivityLoaded] = useState(false);
  const [zapProfiles, setZapProfiles] = useState<Record<string, UserProfile>>({});
  const [zapNotes, setZapNotes] = useState<Record<string, NostrEventSigned>>({});
  // New notes from this profile found by the live subscription below —
  // shown behind a "N new posts" button instead of jumping into the list
  const [pendingNotes, setPendingNotes] = useState<NostrEventSigned[]>([]);
  const notesRef = useRef<NostrEventSigned[]>([]);
  const pendingNotesRef = useRef<NostrEventSigned[]>([]);
  notesRef.current = notes;
  pendingNotesRef.current = pendingNotes;

  useEffect(() => {
    // Stale-while-revalidate: show cached profile + notes instantly,
    // then refresh from relays in the background once they're connected
    const cachedProfile = EventCache.getProfile(pubkey);
    const cachedNotes = PersistentCache.get<NostrEventSigned[]>(`notes_${pubkey}`);
    const cachedReposts = PersistentCache.get<{ repost: NostrEventSigned; original: NostrEventSigned }[]>(`reposts_${pubkey}`);
    const hasCache = !!cachedProfile || !!(cachedNotes && cachedNotes.length > 0);

    if (hasCache) {
      setProfile(cachedProfile || { pubkey });
      setNotes(cachedNotes || []);
      setReposts(cachedReposts || []);
      setLoading(false);
    } else {
      setLoading(true);
    }

    if (relaysConnected) {
      loadProfileData(hasCache);
    }
  }, [pubkey, relaysConnected]);

  // Another person's page starts again from their newest
  useEffect(() => {
    setReachedEnd(false);
    emptyRunsRef.current = 0;
  }, [pubkey]);

  // Three separate ways of learning how many followers there are — a relay's
  // count, a bounded scan, the named list — and each is a floor, never a
  // ceiling. Whichever knows of the most people is the one to believe.
  const raiseFollowers = (found: number) =>
    setFollowersCount(prev => (prev === null ? found : Math.max(prev, found)));

  const loadOlderNotes = async () => {
    const shown = notesRef.current;
    if (loadingOlderRef.current || reachedEnd || shown.length === 0) return;

    let until = Math.min(...shown.map(e => e.created_at || 0)) - 1;
    if (until <= 0) return;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const known = new Set(shown.map(e => e.id));

      for (let attempt = 0; attempt < 3; attempt++) {
        // Every relay is heard out: one with a short memory answering first
        // would end a person's history for all of them
        const older = await NostrCore.fetchUserNotes(pubkey, 50, until, true);

        if (older.length === 0) {
          // A quiet stretch is not the end of a life on nostr — step back a
          // day and ask again
          until -= 86400;
          continue;
        }

        // Not every relay honours `until`; one that ignores it answers with
        // its newest, which would drop today's posts in at the bottom
        const fresh = older.filter(e => !known.has(e.id) && (e.created_at || 0) <= until);
        if (fresh.length > 0) {
          emptyRunsRef.current = 0;
          setNotes(prev => {
            const ids = new Set(prev.map(e => e.id));
            return [...prev, ...fresh.filter(e => !ids.has(e.id))]
              .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
          });
          return;
        }

        const oldestSeen = Math.min(...older.map(e => e.created_at || 0));
        until = !oldestSeen || oldestSeen - 1 >= until ? until - 86400 : oldestSeen - 1;
      }

      // One thin answer can be a gap; two running is the end of what the
      // relays still keep
      emptyRunsRef.current += 1;
      if (emptyRunsRef.current >= 2) setReachedEnd(true);
    } catch (error) {
      console.error('Failed to load older notes:', error);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  // The end of the page coming into view asks for more, with a margin ahead
  // of it so the next page is already arriving
  useEffect(() => {
    const sentinel = bottomRef.current;
    if (!sentinel || loading || reachedEnd) return;

    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadOlderNotes(); },
      { rootMargin: '600px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, reachedEnd, loadingOlder, contentTab, pubkey]);

  /**
   * What this person wrote, as much of it as the relays will admit to.
   *
   * Asked for once, the answer is whatever arrived in the first second, and
   * the relays hold wildly different parts of one person. Measured on a
   * profile with over a thousand notes, asking each of ten relays for one
   * page of fifty: the first to answer, at 171ms, held none of them at all,
   * and three others held none either; six held fifty each, the slowest
   * arriving at 1.5s. So a reader saw a handful of posts from somebody with
   * thousands, and a reload — with different relays answering first — showed
   * the rest.
   *
   * A full page means the relays that answered had plenty, and the rest is
   * read on scrolling like any other page. Only a thin page is asked again,
   * with every relay heard out this time.
   */
  const PAGE = 50;
  /** Below this, the answer is a relay's shrug rather than a person's history */
  const LOOKS_THIN = 20;

  const mergeNotes = (found: NostrEventSigned[]) => {
    if (found.length === 0) return;
    setNotes(prev => {
      const ids = new Set(found.map(e => e.id));
      return [...found, ...prev.filter(e => !ids.has(e.id))]
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    });
  };

  const loadProfileData = async (background: boolean = false) => {
    if (!background) setLoading(true);
    try {
      const [userProfile, userNotes, userReposts] = await Promise.all([
        NostrCore.fetchUserProfile(pubkey),
        NostrCore.fetchUserNotes(pubkey, PAGE),
        NostrCore.fetchReposts([pubkey], 50)
      ]);

      // Thin, so ask again properly — behind what is already on screen, and
      // only this once. The cache keeps whichever answer turned out fuller.
      if (userNotes.length < LOOKS_THIN) {
        void NostrCore.fetchUserNotes(pubkey, PAGE, undefined, true)
          .then(found => {
            if (found.length <= userNotes.length) return;
            mergeNotes(found);
            PersistentCache.set(`notes_${pubkey}`, found.slice(0, 30));
          })
          .catch(() => { /* the quick answer stands */ });
      }

      // On background refresh keep showing cached data if relays return nothing
      if (userProfile) {
        setProfile(userProfile);
      } else if (!background) {
        setProfile({ pubkey });
      }
      if (userNotes.length > 0 || !background) {
        // Whatever was already read further back stays: a refresh brings the
        // newest fifty, and dropping the rest would send the reader back to
        // the top of a page they had walked down
        setNotes(prev => {
          const ids = new Set(userNotes.map(e => e.id));
          return [...userNotes, ...prev.filter(e => !ids.has(e.id))]
            .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
        });
        PersistentCache.set(`notes_${pubkey}`, userNotes.slice(0, 30));
        // The live subscription below can flag a note as "new" while this
        // fetch was still in flight and it already picked the same note up
        // — don't double-count/re-show it as pending
        setPendingNotes(prev => {
          const freshIds = new Set(userNotes.map(e => e.id));
          return prev.filter(e => !freshIds.has(e.id));
        });
      }
      if (userReposts.length > 0 || !background) {
        setReposts(userReposts);
        PersistentCache.set(`reposts_${pubkey}`, userReposts.slice(0, 30));
      }
    } catch (error) {
      console.error('Failed to load profile:', error);
      if (!background) setProfile({ pubkey });
    } finally {
      setLoading(false);
    }
  };

  const handleProfileUpdated = (updatedProfile: Partial<UserProfile>) => {
    setProfile(prev => prev ? { ...prev, ...updatedProfile } : updatedProfile as UserProfile);
    setEditing(false);
  };

  // Live feed for this profile's own notes — same reasoning as the home
  // feed's live subscription: a REQ with `since` keeps streaming new
  // matches as they're published, so new posts show up without polling
  useEffect(() => {
    if (!relaysConnected) return;

    const buildFilters = (since: number): NostrFilter[] => [
      // Same three kinds the first load asks for, so a reply written as a
      // comment turns up live rather than only on the next visit
      { kinds: [EVENT_KINDS.TEXT_NOTE, EVENT_KINDS.POLL, EVENT_KINDS.COMMENT], authors: [pubkey], since }
    ];

    const handleEvent = (event: NostrEventSigned) => {
      const maxTimestamp = Math.floor(Date.now() / 1000) + 300; // 5 min clock-skew tolerance
      if ((event.created_at || 0) > maxTimestamp) return;

      // Don't trust the relay to have actually honored the authors filter
      // below — a relay that ignores/mishandles it would otherwise flood
      // this profile's feed with posts from accounts having nothing to do
      // with it (mirrors the same guard the home feed's live sub has)
      if (event.pubkey !== pubkey) return;

      const shown = [...pendingNotesRef.current, ...notesRef.current];
      if (shown.some(e => e.id === event.id)) return;

      setPendingNotes(prev => {
        if (prev.some(e => e.id === event.id)) return prev;
        // Re-check against notes too — loadProfileData's own refresh can
        // land between the check above and this callback running
        if (notesRef.current.some(e => e.id === event.id)) return prev;
        const merged = [event, ...prev];
        merged.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
        return merged.slice(0, 50);
      });
    };

    let subId: string | null = null;
    let cancelled = false;
    const resubscribe = () => {
      if (subId) NostrCore.unsubscribeLive(subId);
      const shown = [...pendingNotesRef.current, ...notesRef.current];
      // Clamp to now — a single future-dated note would otherwise push the
      // cursor into the future and the subscription would replay nothing
      const cursor = shown.length > 0
        ? Math.min(Math.max(...shown.map(e => e.created_at || 0)) + 1, Math.floor(Date.now() / 1000))
        : Math.floor(Date.now() / 1000);
      subId = NostrCore.subscribeLive(buildFilters(cursor), handleEvent);
    };

    resubscribe();

    // A backgrounded tab's socket can die silently — wait for the relay
    // reconnect to actually finish before resubscribing on tab focus
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      NostrCore.refreshRelayConnections().then(() => {
        if (!cancelled) resubscribe();
      });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const healthCheck = setInterval(() => {
      NostrCore.refreshRelayConnections().then(() => {
        if (!cancelled) resubscribe();
      });
    }, LIVE_RESUBSCRIBE_MS);

    return () => {
      cancelled = true;
      clearInterval(healthCheck);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (subId) NostrCore.unsubscribeLive(subId);
    };
  }, [pubkey, relaysConnected]);

  const showPendingNotes = () => {
    const pending = pendingNotesRef.current;
    if (pending.length === 0) return;
    setNotes(prev => {
      const ids = new Set(pending.map(e => e.id));
      const merged = [...pending, ...prev.filter(e => !ids.has(e.id))];
      PersistentCache.set(`notes_${pubkey}`, merged.slice(0, 30));
      return merged;
    });
    setPendingNotes([]);
    document.querySelector('.app-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOwnProfile || !relaysConnected) return;
    let cancelled = false;
    NostrCore.isFollowing(pubkey).then(result => {
      if (!cancelled) setIsFollowing(result);
    });
    return () => { cancelled = true; };
  }, [pubkey, isOwnProfile, relaysConnected]);

  // Following/followers/join-date are fetched once per profile view — not
  // tied to loadProfileData, so reactions/reposts elsewhere don't re-trigger them
  useEffect(() => {
    if (!relaysConnected) return;
    let cancelled = false;

    // All three numbers, asked three times over the first half-minute, each
    // answer only ever raising what is shown. A profile is usually opened
    // while the pool is still coming up, and every relay that joins knows of
    // more than the last — one asking round shows whichever few were ready.
    //
    // Notes and followers are counted by the relays themselves (NIP-45),
    // which is the only way to learn a total: fetching everything a person
    // ever wrote to count it is not a thing a page can do. Following is
    // exact — it is one list, the person's own.
    const askAround = async (attempt: number) => {
      const raiseNotes = (found: number) =>
        setNoteTotal(prev => Math.max(prev ?? 0, found));

      const [list] = await Promise.all([
        NostrCore.fetchFollowingList(pubkey),
        // Each relay's answer is shown the moment it lands, so the number
        // climbs as they come in rather than waiting on the slowest
        NostrCore.countUserNotes(pubkey, found => { if (!cancelled) raiseNotes(found); }),
        NostrCore.countFollowers(pubkey, found => { if (!cancelled) raiseFollowers(found); })
      ]);
      if (cancelled) return;

      if (list) {
        setFollowingList(prev => (prev && prev.length >= list.length ? prev : list));
      }

      if (attempt < 2) {
        setTimeout(() => { if (!cancelled) askAround(attempt + 1); }, attempt === 0 ? 6000 : 14000);
      }
    };
    askAround(0);
    NostrCore.fetchFollowersCount(pubkey).then(({ count }) => {
      if (!cancelled) raiseFollowers(count);
    });
    NostrCore.fetchAccountCreatedAt(pubkey).then(timestamp => {
      if (!cancelled && timestamp) {
        setJoinedDate(new Date(timestamp * 1000).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
      }
    });

    return () => { cancelled = true; };
  }, [pubkey, relaysConnected]);

  // Zap activity (sent + received) is only worth fetching once the Zaps
  // tab is actually opened
  // Fetched when the tab is first opened, not on every profile visit
  useEffect(() => {
    if (!relaysConnected) return;
    let cancelled = false;
    NostrCore.fetchPaymentTargets(pubkey)
      .then(event => { if (!cancelled) setPaytoEvent(event); })
      .catch(() => { /* nobody has to publish one */ });
    return () => { cancelled = true; };
  }, [pubkey, relaysConnected]);

  useEffect(() => {
    if (contentTab !== 'articles' || articlesLoaded || !relaysConnected) return;
    let cancelled = false;
    NostrCore.fetchArticlesBy(pubkey)
      .then(found => {
        if (cancelled) return;
        setArticles(found);
        setArticlesLoaded(true);
      })
      .catch(error => {
        console.error('Failed to load articles:', error);
        if (!cancelled) setArticlesLoaded(true);
      });
    return () => { cancelled = true; };
  }, [contentTab, articlesLoaded, relaysConnected, pubkey]);

  useEffect(() => {
    if (contentTab !== 'bookmarks' || bookmarksLoaded || !relaysConnected) return;
    let cancelled = false;
    NostrCore.fetchBookmarkedNotes()
      .then(notes => {
        if (cancelled) return;
        setBookmarks(notes);
        setBookmarksLoaded(true);
      })
      .catch(error => {
        console.error('Failed to load bookmarks:', error);
        if (!cancelled) setBookmarksLoaded(true);
      });
    return () => { cancelled = true; };
  }, [contentTab, bookmarksLoaded, relaysConnected]);

  useEffect(() => {
    if (contentTab !== 'zaps' || zapActivityLoaded || !relaysConnected) return;
    let cancelled = false;
    NostrCore.fetchZapActivity(pubkey).then(async activity => {
      if (cancelled) return;
      setZapActivity(activity);
      setZapActivityLoaded(true);

      const counterpartyProfiles = await NostrCore.fetchProfiles(activity.map(z => z.counterpartyPubkey));
      if (!cancelled) setZapProfiles(prev => ({ ...prev, ...Object.fromEntries(counterpartyProfiles) }));

      const noteIds = activity.map(z => z.noteId).filter((id): id is string => !!id);
      if (noteIds.length > 0) {
        const notesById = await NostrCore.fetchEventsByIds(noteIds);
        if (!cancelled) setZapNotes(prev => ({ ...prev, ...Object.fromEntries(notesById) }));
      }
    });
    return () => { cancelled = true; };
  }, [contentTab, zapActivityLoaded, relaysConnected, pubkey]);

  // Reset per-profile caches when switching to a different profile
  useEffect(() => {
    setZapActivity([]);
    setZapActivityLoaded(false);
    setZapProfiles({});
    setZapNotes({});
    setFollowingList(null);
    setFollowersCount(null);
    setNoteTotal(null);
    setFollowersList(null);
    setFollowersCapped(false);
    setPeopleProfiles(new Map());
    setJoinedDate(null);
    setIsBlocked(NostrCore.isBlocked(pubkey));
  }, [pubkey]);

  // Followers are only worth the relay scan once that tab is opened.
  // Profiles for both lists are fetched here too, so the cards show names
  // and avatars instead of a column of truncated keys.
  useEffect(() => {
    if (contentTab !== 'following' && contentTab !== 'followers') return;
    if (!relaysConnected) return;
    let cancelled = false;

    const loadNames = async (pubkeys: string[]) => {
      if (pubkeys.length === 0) return;
      const profiles = await NostrCore.fetchProfiles(pubkeys);
      if (!cancelled) {
        setPeopleProfiles(prev => new Map([...prev, ...profiles]));
      }
    };

    if (contentTab === 'following') {
      if (followingList) loadNames(followingList);
    } else if (followersList === null) {
      NostrCore.fetchFollowers(pubkey).then(({ pubkeys, capped }) => {
        if (cancelled) return;
        setFollowersList(pubkeys);
        setFollowersCapped(capped);
        // Both this and the header count are samples of whatever relays
        // answered in time, so two separate queries disagree. Once we have
        // names on screen, that list is the number to show.
        raiseFollowers(pubkeys.length);
        loadNames(pubkeys);
      });
    } else {
      loadNames(followersList);
    }

    return () => { cancelled = true; };
  }, [contentTab, relaysConnected, pubkey, followingList, followersList]);

  const handleFollowToggle = async () => {
    if (followLoading || isFollowing === null) return;
    setFollowLoading(true);
    // The button reads the new way at once; the contact list is fetched and
    // rewritten underneath, and the button goes back if that fails
    const was = isFollowing;
    setIsFollowing(!isFollowing);
    try {
      if (was) {
        await NostrCore.unfollowUser(pubkey);
      } else {
        try {
          await NostrCore.followUser(pubkey);
        } catch (error) {
          if (error instanceof Error && error.message === NostrCore.NO_EXISTING_CONTACT_LIST) {
            if (!window.confirm(NO_CONTACT_LIST_PROMPT)) { setIsFollowing(was); return; }
            await NostrCore.followUser(pubkey, { createIfMissing: true });
          } else {
            throw error;
          }
        }
      }
    } catch (error) {
      setIsFollowing(was);
      console.error('Failed to update follow list:', error);
      alert(error instanceof Error ? error.message : t('Failed to update follow list'));
    } finally {
      setFollowLoading(false);
    }
  };

  const handleBlockToggle = async () => {
    if (blockLoading) return;
    setBlockLoading(true);
    try {
      if (isBlocked) {
        await NostrCore.unblockUser(pubkey);
        setIsBlocked(false);
      } else {
        await NostrCore.blockUser(pubkey);
        setIsBlocked(true);
      }
    } catch (error) {
      console.error('Failed to update block list:', error);
      alert(error instanceof Error ? error.message : t('Failed to update block list'));
    } finally {
      setBlockLoading(false);
    }
  };

  const handleCopyNpub = async () => {
    const ok = await copyToClipboard(npubHandle);
    if (ok) {
      setNpubCopied(true);
      setTimeout(() => setNpubCopied(false), 1500);
    }
  };

  if (loading) {
    return <div className="profile-page"><div className="loading">{!relaysConnected ? 'Connecting to relays...' : 'Loading profile...'}</div></div>;
  }

  if (!profile) {
    return <div className="profile-page"><div className="error">{t("Profile not found")}</div></div>;
  }

  // A kind-1 note referencing another event is a reply
  const isReply = (e: NostrEventSigned) => e.tags.some(t => t[0] === 'e');
  const visibleNotes = notes.filter(e => (contentTab === 'replies' ? isReply(e) : !isReply(e)));
  const visiblePendingNotes = pendingNotes.filter(e => (contentTab === 'replies' ? isReply(e) : !isReply(e)));

  // Posts tab interleaves this user's own notes with what they've
  // reposted, X-style, sorted newest first by whichever action is newer
  type TimelineItem =
    | { type: 'note'; key: string; createdAt: number; event: NostrEventSigned }
    | { type: 'repost'; key: string; createdAt: number; repost: NostrEventSigned; original: NostrEventSigned };

  const timelineItems: TimelineItem[] = contentTab === 'replies'
    ? visibleNotes.map(event => ({ type: 'note', key: event.id, createdAt: event.created_at || 0, event }))
    : [
        ...visibleNotes.map(event => ({ type: 'note' as const, key: event.id, createdAt: event.created_at || 0, event })),
        ...reposts.map(({ repost, original }) => ({
          type: 'repost' as const,
          key: repost.id,
          createdAt: repost.created_at || 0,
          repost,
          original
        }))
      ].sort((a, b) => b.createdAt - a.createdAt);

  const mediaThumbnails = notes
    .map(firstMediaThumbnail)
    .filter((thumb): thumb is MediaThumbnail => thumb !== null);

  const displayName = profile.display_name || profile.name || formatAddress(pubkey);
  const coverImage = profile.banner || 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
  const npubHandle = NostrCrypto.npubEncode(pubkey) || pubkey;
  const targets = paymentTargets(profile, paytoEvent);

  return (
    <div className="profile-page">
      <div className="profile-container">
        <div 
          className="profile-banner"
          style={profile.banner ? { backgroundImage: `url(${profile.banner})` } : { background: coverImage }}
        />

        <div className="profile-content">
          <div className="profile-header">
            <div className="profile-header-top">
              {profile.picture ? (
                <img
                  src={profile.picture}
                  alt={displayName}
                  className="profile-avatar-large"
                                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <div className="profile-avatar-large-placeholder">
                  {displayName.charAt(0).toUpperCase()}
                </div>
              )}

              {isOwnProfile && (
                <button
                  className="btn btn-primary btn-small"
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? t('Cancel') : t('Edit Profile')}
                </button>
              )}
              {!isOwnProfile && (
                <div className="profile-header-actions">
                  {isFollowing !== null && (
                    <button
                      className={`btn btn-small ${isFollowing ? 'btn-secondary' : 'btn-primary'}`}
                      onClick={handleFollowToggle}
                      disabled={followLoading}
                    >
                      {/* What it will be, not a row of dots: the answer is
                          already known, the publishing behind it is not
                          something the reader has to watch */}
                      {isFollowing ? t('Unfollow') : t('Follow')}
                    </button>
                  )}
                  <button
                    className={`btn btn-small ${isBlocked ? 'btn-secondary' : 'btn-danger'}`}
                    onClick={handleBlockToggle}
                    disabled={blockLoading}
                  >
                    {blockLoading ? '...' : isBlocked ? t('Unmute') : t('Mute')}
                  </button>
                  {profile.lud16 && (
                    <ZapButton
                      lud16={profile.lud16}
                      recipientPubkey={pubkey}
                      recipientName={displayName}
                      recipientEmojis={profile.emojis}
                      recipientPicture={profile.picture}
                      triggerClassName="btn btn-secondary btn-small btn-with-icon"
                    >
                      <ZapIcon /> {t("Zap")}
                    </ZapButton>
                  )}
                  {onNavigateToMessages && (
                    <button
                      className="btn btn-secondary btn-small btn-with-icon"
                      onClick={() => onNavigateToMessages(pubkey)}
                    >
                      <MessageIcon /> {t("Message")}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="profile-info">
              <h1 className="profile-name">
                <EmojiText text={displayName} emojis={profile.emojis} />
              </h1>
              <WotBadge pubkey={profile.pubkey} long />
              {profile.nip05 && (
                <p className="profile-nip05">
                  <Nip05Handle nip05={profile.nip05} pubkey={profile.pubkey} />
                </p>
              )}
              <p className="profile-handle">
                {formatAddress(npubHandle)}
                <button
                  type="button"
                  className="copy-npub-btn"
                  onClick={handleCopyNpub}
                  title={t("Copy npub")}
                >
                  {npubCopied ? <CheckIcon /> : <CopyIcon />}
                </button>
              </p>
              {profile.about && (
                // A bio is where people put their website, their other
                // accounts and the topics they post about — as plain text
                // none of it could be followed. Pictures stay links here:
                // a bio is a paragraph, not a gallery.
                <p className="profile-bio">
                  <RichText
                    content={profile.about}
                    emojis={profile.emojis}
                    onNavigateToProfile={onNavigateToProfile}
                    onNavigateToNote={onNavigateToNote}
                    onNavigateToTopic={onNavigateToTopic}
                  />
                </p>
              )}
              {/* The one-line facts about somebody, each on its own line.
                  Left inline they queued up beside each other — a website
                  and a lightning address sharing a row read as one thing. */}
              <div className="profile-meta">
                {profile.website && (() => {
                  const site = describeWebsite(profile.website);
                  return site.href ? (
                    <a href={site.href} target="_blank" rel="noopener noreferrer" className="profile-website">
                      🔗 {site.label}
                    </a>
                  ) : (
                    <span className="profile-website">🔗 {site.label}</span>
                  );
                })()}
                {profile.lud16 && (
                  <span className="profile-lightning">⚡ {profile.lud16}</span>
                )}
                {/* The ways to pay that are not lightning: an address to copy,
                    and a link a wallet on this device can pick up. Only what
                    reads as an address of that kind is shown — "here is where
                    to send money" is the wrong place to print whatever the
                    field happened to contain. */}
                {targets.length > 0 && (
                  <div className="profile-payments">
                    {targets.map(target => (
                    <span key={target.address} className="profile-payment">
                      <a
                        className="profile-payment-label"
                        href={target.uri}
                        title={`Open ${target.label} in a wallet on this device`}
                      >
                        {target.label === 'Bitcoin' ? (
                          <BitcoinIcon className="profile-payment-icon" />
                        ) : target.label === 'Monero' ? (
                          <MoneroIcon className="profile-payment-icon" />
                        ) : (
                          <span className="profile-payment-generic" aria-hidden="true">◈</span>
                        )}
                        {' '}{target.label}
                      </a>
                      <code className="profile-payment-address" title={target.address}>
                        {shortAddress(target.address)}
                      </code>
                      <button
                        type="button"
                        className="profile-payment-copy"
                        title={`Copy the ${target.label} address`}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(target.address);
                            setCopiedTarget(target.address);
                            setTimeout(() => setCopiedTarget(null), 2000);
                          } catch {
                            prompt(`Copy this ${target.label} address:`, target.address);
                          }
                        }}
                      >
                        {copiedTarget === target.address ? <CheckIcon /> : <CopyIcon />}
                      </button>
                    </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="profile-stats">
                <div className="stat">
                  {/* What the relays count, where they will count (NIP-45).
                      Where none will, what this page has read so far, marked
                      as the floor it is rather than passed off as a total */}
                  <span
                    className="stat-value"
                    title={noteTotal !== null
                      ? t('The most any relay reports — relays count only their own shelf')
                      : t('How much has been read so far; no relay would say the total')}
                  >
                    {noteTotal !== null
                      ? noteTotal.toLocaleString()
                      : `${notes.length}${reachedEnd ? '' : '+'}`}
                  </span>
                  <span className="stat-label">{t("Notes")}</span>
                </div>
                {followingList !== null && (
                  <button
                    type="button"
                    className="stat stat-clickable"
                    onClick={() => setContentTab('following')}
                  >
                    <span className="stat-value">{followingList.length.toLocaleString()}</span>
                    <span className="stat-label">{t("Following")}</span>
                  </button>
                )}
                {followersCount !== null && (
                  <button
                    type="button"
                    className="stat stat-clickable"
                    onClick={() => setContentTab('followers')}
                  >
                    <span
                      className="stat-value"
                      title={t("The most any relay reports — relays count only their own shelf")}
                    >
                      {followersCount.toLocaleString()}
                    </span>
                    <span className="stat-label">{t("Followers")}</span>
                  </button>
                )}
              </div>
              {joinedDate && <p className="profile-joined">📅 Joined {joinedDate}</p>}
            </div>
          </div>

          {editing && isOwnProfile && (
            <EditProfileForm 
              profile={profile}
              onSave={handleProfileUpdated}
            />
          )}

          <div className="profile-notes">
            <div className="feed-tabs">
              <button
                className={`feed-tab ${contentTab === 'posts' ? 'active' : ''}`}
                onClick={() => setContentTab('posts')}
              >
                {t("Posts")}
              </button>
              <button
                className={`feed-tab ${contentTab === 'articles' ? 'active' : ''}`}
                onClick={() => setContentTab('articles')}
              >
                {t("Articles")}
              </button>
              <button
                className={`feed-tab ${contentTab === 'replies' ? 'active' : ''}`}
                onClick={() => setContentTab('replies')}
              >
                {t("Replies")}
              </button>
              <button
                className={`feed-tab ${contentTab === 'media' ? 'active' : ''}`}
                onClick={() => setContentTab('media')}
              >
                {t("Media")}
              </button>
              {/* Only your own: a server lists what it holds for an account,
                  and nobody else's files are yours to fetch or take away */}
              {isOwnProfile && (
                <button
                  className={`feed-tab ${contentTab === 'uploads' ? 'active' : ''}`}
                  onClick={() => setContentTab('uploads')}
                >
                  {t("Uploads")}
                </button>
              )}
              <button
                className={`feed-tab ${contentTab === 'zaps' ? 'active' : ''}`}
                onClick={() => setContentTab('zaps')}
              >
                {t("Zaps")}
              </button>
              {isOwnProfile && (
                <button
                  className={`feed-tab ${contentTab === 'bookmarks' ? 'active' : ''}`}
                  onClick={() => setContentTab('bookmarks')}
                >
                  {t("Bookmarks")}
                </button>
              )}
              <button
                className={`feed-tab ${contentTab === 'following' ? 'active' : ''}`}
                onClick={() => setContentTab('following')}
              >
                {t("Following")}
              </button>
              <button
                className={`feed-tab ${contentTab === 'followers' ? 'active' : ''}`}
                onClick={() => setContentTab('followers')}
              >
                {t("Followers")}
              </button>
            </div>

            {(contentTab === 'posts' || contentTab === 'replies') && visiblePendingNotes.length > 0 && (
              <button className="new-posts-btn" onClick={showPendingNotes}>
                ↑ Show {visiblePendingNotes.length} new {visiblePendingNotes.length === 1 ? 'post' : 'posts'}
              </button>
            )}

            {(contentTab === 'posts' || contentTab === 'replies') && (
              timelineItems.length === 0 ? (
                <div className="empty-state">
                  <p>{contentTab === 'replies' ? t('No replies yet') : t('No notes yet')}</p>
                </div>
              ) : (
                <div className="events-list">
                  {timelineItems.map((item) => item.type === 'repost' ? (
                    <div key={item.key} className="reposted-item">
                      <div className="reposted-label">
                        <ProfileHoverCard
                          pubkey={pubkey}
                          profile={profile}
                          onNavigateToProfile={onNavigateToProfile}
                        >
                          <button
                            type="button"
                            className="reposted-by"
                            onClick={() => onNavigateToProfile(pubkey)}
                          >
                            {profile.picture && <Pic src={profile.picture} className="reposted-avatar" width={24} height={24} />}
                            <EmojiText text={displayName} emojis={profile.emojis} />
                          </button>
                        </ProfileHoverCard>
                        {' '}Reposted
                      </div>
                      <EventCard
                        event={item.original}
                        showMuted={item.original.pubkey === pubkey}
                        onNavigateToProfile={onNavigateToProfile}
                        onNavigateToNote={onNavigateToNote}
                        onNavigateToTopic={onNavigateToTopic}
                        onRefresh={loadProfileData}
                      />
                    </div>
                  ) : (
                    <EventCard
                      key={item.key}
                      event={item.event}
                      showMuted={item.event.pubkey === pubkey}
                      onNavigateToProfile={onNavigateToProfile}
                      onNavigateToNote={onNavigateToNote}
                      onNavigateToTopic={onNavigateToTopic}
                      onRefresh={loadProfileData}
                    />
                  ))}
                </div>
              )
            )}

            {(contentTab === 'posts' || contentTab === 'replies') && timelineItems.length > 0 && (
              <div className="feed-end" ref={bottomRef}>
                {loadingOlder
                  ? t('Loading older posts…')
                  : reachedEnd
                    ? t('That is as far back as the relays go')
                    : ''}
              </div>
            )}

            {contentTab === 'articles' && (
              !articlesLoaded ? (
                <div className="loading">{t("Looking for articles…")}</div>
              ) : articles.length === 0 ? (
                <div className="empty-state">
                  <p>{t("No long-form articles")}</p>
                </div>
              ) : (
                <div className="events-list">
                  {articles.map(article => (
                    <EventCard
                      key={article.id}
                      event={article}
                      showMuted={article.pubkey === pubkey}
                      onNavigateToProfile={onNavigateToProfile}
                      onNavigateToNote={onNavigateToNote}
                      onNavigateToTopic={onNavigateToTopic}
                    />
                  ))}
                </div>
              )
            )}

            {contentTab === 'uploads' && isOwnProfile && (
              <UploadedMedia pubkey={pubkey} />
            )}

            {contentTab === 'media' && (
              mediaThumbnails.length === 0 ? (
                <div className="empty-state">
                  <p>{t("No media posts yet")}</p>
                </div>
              ) : (
                <div className="media-grid">
                  {mediaThumbnails.map(thumb => (
                    <button
                      key={thumb.noteId}
                      type="button"
                      className="media-grid-item"
                      onClick={() => onNavigateToNote?.(thumb.noteId)}
                    >
                      {thumb.type === 'video' ? (
                        <video src={thumb.url} muted playsInline />
                      ) : (
                        <Thumbnail
                          src={thumb.url}
                          fallback={thumb.type === 'embed' ? '🎬' : '🖼'}
                          fallbackClassName="media-grid-fallback"
                        />
                      )}
                      {thumb.type === 'video' && <span className="media-grid-play">▶</span>}
                    </button>
                  ))}
                </div>
              )
            )}

            {contentTab === 'bookmarks' && (
              bookmarks.length === 0 ? (
                <div className="empty-state">
                  <p>{bookmarksLoaded ? t('Nothing bookmarked yet') : t('Loading bookmarks...')}</p>
                </div>
              ) : (
                <div className="events-list">
                  {bookmarks.map(note => (
                    <EventCard
                      key={note.id}
                      event={note}
                      showMuted={note.pubkey === pubkey}
                      onNavigateToProfile={onNavigateToProfile}
                      onNavigateToNote={onNavigateToNote}
                      onNavigateToTopic={onNavigateToTopic}
                      onRefresh={loadProfileData}
                    />
                  ))}
                </div>
              )
            )}

            {contentTab === 'zaps' && (
              zapActivity.length === 0 ? (
                <div className="empty-state">
                  <p>{zapActivityLoaded ? t('No zap activity yet') : t('Loading zaps...')}</p>
                </div>
              ) : (
                <div className="sent-zaps-list">
                  {zapActivity.map(zap => {
                    const counterpartyProfile = zapProfiles[zap.counterpartyPubkey];
                    const counterpartyName = counterpartyProfile?.display_name || counterpartyProfile?.name || formatAddress(zap.counterpartyPubkey);
                    const counterpartyHandle = counterpartyProfile?.nip05
                      || formatAddress(NostrCrypto.npubEncode(zap.counterpartyPubkey) || zap.counterpartyPubkey);
                    const zappedNote = zap.noteId ? zapNotes[zap.noteId] : undefined;
                    return (
                      <div key={zap.id} className="sent-zap-item">
                        <div className="sent-zap-header">
                          <span className={`zap-direction zap-direction-${zap.direction}`}>
                            {zap.direction === 'sent' ? t('Sent to') : t('Received from')}
                          </span>
                          <button
                            type="button"
                            className="sent-zap-recipient"
                            onClick={() => onNavigateToProfile(zap.counterpartyPubkey)}
                          >
                            {counterpartyProfile?.picture ? (
                              <Pic src={counterpartyProfile.picture} className="sent-zap-recipient-avatar" width={24} height={24} />
                            ) : (
                              <span className="sent-zap-recipient-avatar-placeholder">
                                {counterpartyName.charAt(0).toUpperCase()}
                              </span>
                            )}
                            <span className="sent-zap-recipient-info">
                              <span className="sent-zap-recipient-name">{counterpartyName}</span>
                              <span className="sent-zap-recipient-handle">{counterpartyHandle}</span>
                            </span>
                          </button>
                          <div className="sent-zap-meta">
                            <span className="sent-zap-amount">⚡ {formatSats(zap.sats)} sats</span>
                            <span className="sent-zap-time">{formatDate(new Date(zap.createdAt * 1000))}</span>
                          </div>
                        </div>
                        {zappedNote && (
                          <QuotedNoteCard
                            event={zappedNote}
                            onNavigateToProfile={onNavigateToProfile}
                            onNavigateToNote={onNavigateToNote}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}

            {(contentTab === 'following' || contentTab === 'followers') && (() => {
              const list = contentTab === 'following' ? followingList : followersList;

              if (list === null) {
                return (
                  <div className="empty-state">
                    <p>Loading {contentTab}...</p>
                  </div>
                );
              }
              if (list.length === 0) {
                return (
                  <div className="empty-state">
                    <p>
                      {contentTab === 'following'
                        ? t('Not following anyone yet')
                        : t('No followers found')}
                    </p>
                  </div>
                );
              }

              return (
                <>
                  <div className="people-results">
                    {list.map(personPubkey => {
                      const person = peopleProfiles.get(personPubkey);
                      const name = person?.display_name || person?.name || formatAddress(personPubkey);
                      const handle = person?.nip05
                        || formatAddress(NostrCrypto.npubEncode(personPubkey) || personPubkey);
                      return (
                        <button
                          key={personPubkey}
                          type="button"
                          className="person-card"
                          onClick={() => onNavigateToProfile(personPubkey)}
                        >
                          {person?.picture ? (
                            <Pic src={person.picture} className="person-avatar" width={48} height={48} />
                          ) : (
                            <div className="person-avatar-placeholder">{name.charAt(0).toUpperCase()}</div>
                          )}
                          <div className="person-info">
                            <div className="person-name"><EmojiText text={name} emojis={person?.emojis} /></div>
                            <div className="person-handle">
                              {person?.nip05
                                ? <Nip05Handle nip05={person.nip05} pubkey={personPubkey} />
                                : handle}
                            </div>
                            {person?.about && (
                              <div className="person-bio">
                                <EmojiText text={person.about} emojis={person.emojis} />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {contentTab === 'followers' && followersCapped && (
                    <p className="profile-joined">
                      Showing the first {list.length} followers the connected relays have indexed — Nostr has no
                      authoritative follower list, so this is a sample, not a total.
                    </p>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProfilePage;
