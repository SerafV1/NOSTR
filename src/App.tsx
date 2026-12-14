import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import {
  Routes,
  Route,
  Navigate,
  Link,
  useNavigate,
  useLocation,
  useParams,
  useSearchParams
} from 'react-router-dom';
import { CredentialManager, NostrCrypto } from './nostr/crypto';
import { getRelayPool, DEFAULT_RELAYS } from './nostr/relay';
import {
  NotificationCore,
  NotificationStore,
  cacheNotifications,
  dropMuted,
  dropStrangers,
  notificationsFromFollowsOnly
} from './nostr/notifications';
import { DirectMessageCore, DirectMessageStore } from './nostr/dm';
import { NostrCore, EventCache } from './nostr/core';
import { clearSession as clearBunkerSession, onSigningWait } from './nostr/bunker';
import { UserProfile, EVENT_KINDS } from './types';
import './fonts.css';
import './index.css';
import LoginPage from './components/LoginPage';
import HomePage from './components/HomePage';
import ProfilePage from './components/ProfilePage';
import SearchPage from './components/SearchPage';
import NotePage from './components/NotePage';
import SettingsPage from './components/SettingsPage';
import NotificationsPage from './components/NotificationsPage';
import MessagesPage from './components/MessagesPage';
import ComposeModal from './components/ComposeModal';
import LivePage from './components/LivePage';
import GroupsPage from './components/GroupsPage';
import LiveTogetherPage from './components/LiveTogetherPage';
import LiveStreamPage from './components/LiveStreamPage';
import LiveChatPage from './components/LiveChatPage';
import LiveViewersPage from './components/LiveViewersPage';
import LiveZappersPage from './components/LiveZappersPage';
import { BellIcon, MessageIcon, SettingsIcon, ZapIcon } from './components/Icons';
import SupportersPage from './components/SupportersPage';
import AccountMenu from './components/AccountMenu';
import ExtensionSync from './components/ExtensionSync';
import Toaster from './components/Toaster';
import { forgetAccount, listAccounts, switchToAccount } from './nostr/accounts';
import RazrWordmark from './components/RazrWordmark';
import { decodeLiveNaddr, encodeLiveNaddr } from './utils/liveStream';
import { useHostStream } from './hooks/useHostStream';
import WaitingForStream from './components/WaitingForStream';
import ArticlePage from './components/ArticlePage';
import { t } from './i18n';


// URL-safe encode/decode for note ids and pubkeys — bech32 (note1.../npub1...)
// with a raw-hex fallback so malformed or hand-typed links still resolve
function encodeNoteParam(noteId: string): string {
  return NostrCrypto.encodeNote(noteId) || noteId;
}

function GroupsRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  return (
    <GroupsPage
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  );
}

function decodeNoteParam(param: string | undefined): string | null {
  if (!param) return null;
  if (/^[0-9a-fA-F]{64}$/.test(param)) return param;
  return NostrCrypto.decodeNote(param);
}

function encodeNpubParam(pubkey: string): string {
  return NostrCrypto.npubEncode(pubkey) || pubkey;
}

function decodeNpubParam(param: string | undefined): string | null {
  if (!param) return null;
  if (/^[0-9a-fA-F]{64}$/.test(param)) return param;
  return NostrCrypto.npubDecode(param) || null;
}

interface RouteCallbacks {
  relaysConnected: boolean;
  publicKey: string;
  onNavigateToProfile: (pubkey: string) => void;
  onNavigateToNote: (noteId: string) => void;
  onNavigateToTopic: (topic: string) => void;
  onNavigateToMessages: (recipient?: string) => void;
  onMarkNotificationsRead: () => void;
  onMarkMessagesRead: () => void;
}

function ProfileRoute({ relaysConnected, publicKey, onNavigateToProfile, onNavigateToNote, onNavigateToTopic, onNavigateToMessages }: RouteCallbacks) {
  const { npub } = useParams();
  const pubkey = decodeNpubParam(npub);

  if (!pubkey) {
    return <div className="profile-page"><div className="error">{t("Invalid profile link")}</div></div>;
  }

  return (
    <ProfilePage
      pubkey={pubkey}
      isOwnProfile={pubkey === publicKey}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
      onNavigateToMessages={onNavigateToMessages}
    />
  );
}

function NoteRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  const { noteId: encodedId } = useParams();
  const navigate = useNavigate();
  const noteId = decodeNoteParam(encodedId);

  if (!noteId) {
    return <div className="note-page"><div className="error">{t("Invalid note link")}</div></div>;
  }

  return (
    <NotePage
      noteId={noteId}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
      onBack={() => navigate(-1)}
    />
  );
}

function SearchRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote }: RouteCallbacks) {
  const [searchParams] = useSearchParams();
  const topic = searchParams.get('topic');

  return (
    <SearchPage
      // Remount on topic change so a fresh #hashtag navigation always
      // re-runs the search instead of reusing stale component state
      key={topic || ''}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      initialTopic={topic}
    />
  );
}

function ArticleRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  const { naddr } = useParams();
  const address = naddr ? decodeLiveNaddr(naddr) : null;

  // The same bech32 as a stream's, pointing at a different kind
  if (!address || address.kind !== EVENT_KINDS.LONG_FORM) {
    return <div className="article-page"><div className="error">{t("That is not an article link")}</div></div>;
  }

  return (
    <ArticlePage
      kind={address.kind}
      pubkey={address.pubkey}
      identifier={address.identifier}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  );
}

function LiveStreamRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  const { naddr } = useParams();
  const target = useHostStream(naddr, relaysConnected);

  if (target.state === 'unreadable') {
    return <div className="live-stream-page"><div className="error">{t("Invalid stream link")}</div></div>;
  }
  if (target.state === 'waiting') {
    return <WaitingForStream host={target.host} className="live-stream-page" />;
  }
  const address = target.address;

  return (
    <LiveStreamPage
      // A link that follows the broadcaster hands the same page a different
      // stream when they next go on air, and everything watching one — the
      // chat, the counts — has to start over rather than be topped up
      key={`${address.pubkey}:${address.identifier}`}
      kind={address.kind}
      pubkey={address.pubkey}
      identifier={address.identifier}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  );
}

function LiveTogetherRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  // Two streams, named one after the other in the address so the page can be
  // shared as what it is: "watch these two together"
  const { naddr, other } = useParams();
  const naddrs = [naddr, other].filter((n): n is string => Boolean(n));
  const known = naddrs.filter(n => decodeLiveNaddr(n));

  if (known.length < 2) {
    return <div className="live-together-page"><div className="error">{t("Two stream links are needed to watch two streams")}</div></div>;
  }

  return (
    <LiveTogetherPage
      naddrs={known}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  );
}

function LiveChatRoute({ relaysConnected, onNavigateToProfile, onNavigateToNote, onNavigateToTopic }: RouteCallbacks) {
  const { naddr } = useParams();
  const target = useHostStream(naddr, relaysConnected);

  if (target.state === 'unreadable') {
    return <div className="live-chat-page"><div className="error">{t("Invalid stream link")}</div></div>;
  }
  if (target.state === 'waiting') {
    return <WaitingForStream host={target.host} className="live-chat-page" />;
  }
  const address = target.address;

  return (
    <LiveChatPage
      key={`${address.pubkey}:${address.identifier}`}
      kind={address.kind}
      pubkey={address.pubkey}
      identifier={address.identifier}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  );
}

function LiveViewersRoute({ relaysConnected }: RouteCallbacks) {
  const { naddr } = useParams();
  const target = useHostStream(naddr, relaysConnected);

  if (target.state === 'unreadable') {
    return <div className="live-viewers-page"><div className="error">{t("Invalid stream link")}</div></div>;
  }
  if (target.state === 'waiting') {
    return <WaitingForStream host={target.host} className="live-viewers-page" />;
  }
  const address = target.address;

  return (
    <LiveViewersPage
      key={`${address.pubkey}:${address.identifier}`}
      kind={address.kind}
      pubkey={address.pubkey}
      identifier={address.identifier}
      relaysConnected={relaysConnected}
    />
  );
}

function LiveZappersRoute({ relaysConnected, onNavigateToProfile }: RouteCallbacks) {
  const { naddr } = useParams();
  const target = useHostStream(naddr, relaysConnected);

  if (target.state === 'unreadable') {
    return <div className="live-chat-page"><div className="error">{t("Invalid stream link")}</div></div>;
  }
  if (target.state === 'waiting') {
    return <WaitingForStream host={target.host} className="live-chat-page live-zappers-page" />;
  }
  const address = target.address;

  return (
    <LiveZappersPage
      key={`${address.pubkey}:${address.identifier}`}
      kind={address.kind}
      pubkey={address.pubkey}
      identifier={address.identifier}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
    />
  );
}

function MessagesRoute({ relaysConnected, publicKey, onNavigateToProfile, onNavigateToNote, onMarkMessagesRead }: RouteCallbacks) {
  const navigate = useNavigate();
  const { npub } = useParams();
  const recipient = decodeNpubParam(npub);

  return (
    <MessagesPage
      pubkey={publicKey}
      relaysConnected={relaysConnected}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToStream={(naddr) => navigate(`/live/${naddr}`)}
      onMarkRead={onMarkMessagesRead}
      initialRecipient={recipient}
    />
  );
}

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(CredentialManager.isLoggedIn());
  const [publicKey, setPublicKey] = useState(CredentialManager.getPublicKey() || '');
  const [relaysConnected, setRelaysConnected] = useState(false);
  const [ownProfile, setOwnProfile] = useState<UserProfile | null>(
    () => EventCache.getProfile(CredentialManager.getPublicKey() || '') || null
  );
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [showComposeFab, setShowComposeFab] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  // Small screens collapse the destinations behind one button
  const [navOpen, setNavOpen] = useState(false);
  /**
   * Whether the row of destinations fits beside the title and the buttons.
   * It used to collapse into a menu button below a fixed width, measured
   * for the English labels; in German they are half as long again, and the
   * row ran under the tip button. Now it is measured: the row's own width,
   * taken while it is laid out in full, against the room there is.
   */
  const [navCollapsed, setNavCollapsed] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const navNeeds = useRef(0);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => {
      const nav = navRef.current;
      if (nav) {
        // The items laid out in one row for a moment, unseen, whether or not
        // the menu is folded away right now — so the answer never depends
        // on the state it is deciding
        nav.classList.add('nav-measuring');
        const items = Array.from(nav.children) as HTMLElement[];
        const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
        navNeeds.current = items.reduce((sum, item) => sum + item.offsetWidth, 0) + gap * Math.max(0, items.length - 1);
        nav.classList.remove('nav-measuring');
      }
      const room = header.clientWidth - (titleRef.current?.offsetWidth || 0) - (rightRef.current?.offsetWidth || 0) - 48;
      setNavCollapsed(navNeeds.current > 0 && navNeeds.current > room);
    };
    measure();
    // Laid out first in a fallback font, the labels measure wider than they
    // are; once the real one is in, they are measured again
    void document.fonts?.ready.then(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  // Signing through a remote signer takes as long as approving it does, and
  // in the meantime a like otherwise looks like it did nothing
  const [awaitingSignature, setAwaitingSignature] = useState(0);

  useEffect(() => onSigningWait(setAwaitingSignature), []);

  const mainRef = useRef<HTMLElement>(null);

  const navigate = useNavigate();
  const location = useLocation();

  // The chat and the viewer count each open as a window of their own — an
  // OBS browser source, or something to keep beside the video. The app's
  // chrome would only take up room they don't have.
  const poppedOutChat = /^\/live\/[^/]+\/(chat|viewers|zappers)$/.test(location.pathname);

  // Watching a stream and reading its chat needs no account, and demanding
  // one made the popped-out chat useless as an OBS browser source: OBS opens
  // the page in a browser of its own, with none of this browser's storage, so
  // it only ever saw the login screen. Writing still asks for a login, in the
  // chat box itself.
  //
  // A single note and a long-form post are the same case. Both are what a
  // link to this client points at, and showing a login screen to whoever
  // followed that link wasted the link — the note is public on the relays
  // either way, and every other client shows it. It is also the only thing
  // a search engine could ever read here: a crawler has no account, so
  // behind the login screen there was one page to index, repeated at every
  // address. A profile stays behind it.
  const publicPage = /^\/(live|e|a|supporters)(\/|$)/.test(location.pathname);
  const browsingAnonymously = !isLoggedIn && publicPage;

  // Show a "back to top" button once the page content is scrolled down a
  // bit — .app-main is the actual scrolling element (the window itself
  // never scrolls, .app is pinned to 100vh), so the listener has to live
  // on it rather than on window
  // Keyed on isLoggedIn: the login screen returns early, before <main>
  // exists, so a mount-only effect would bind to nothing and — never
  // running again — leave the button dead for the whole session after
  // signing in.
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onScroll = () => setShowBackToTop(el.scrollTop > 400);
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [isLoggedIn]);

  // Each page starts scrolled to the top, so the button should too
  useEffect(() => {
    setShowBackToTop(false);
    setNavOpen(false); // picking a destination closes the menu behind you
  }, [location.pathname]);

  // Initialize relays on mount
  useEffect(() => {
    const initializeRelays = async () => {
      const relayPool = getRelayPool();
      let connectedCount = 0;

      // Get excluded and saved relays (use unfiltered for initialization)
      const excludedRelays = relayPool.getExcludedRelays();
      const savedConfigs = relayPool.getAllSavedRelayConfigs();
      const savedUrls = new Set(savedConfigs.map(c => c.url));

      // Combine DEFAULT_RELAYS with saved relays, excluding any that user removed
      const allRelayUrls = Array.from(
        new Set([
          ...DEFAULT_RELAYS.filter(url => !excludedRelays.has(url)),
          ...savedUrls
        ])
      );

      console.log('[App] Initializing relays with:', allRelayUrls);
      console.log('[App] Excluded relays:', Array.from(excludedRelays));

      // Set a timeout - mark as connected after 5 seconds even if not all relays ready
      const timeout = setTimeout(() => {
        console.warn('[App] Relay initialization timeout');
        if (connectedCount === 0) {
          console.warn('[App] No relays connected, proceeding with fallback');
          setRelaysConnected(true);
        }
      }, 5000);

      // Connect to all relays in parallel — serial connects made startup
      // take up to 10s per slow relay.
      //
      // Reading starts at the first relay that answers, not at the last. The
      // page used to wait for every one of them, so a relay refusing
      // connections or timing out held up the whole app: the popped-out chat
      // measured 2.5s before it even asked for a message, most of it spent
      // waiting on relays that were never going to answer.
      let opened = false;
      const results = await Promise.all(
        allRelayUrls.map(relay => relayPool.addRelay(relay).then(ok => {
          if (ok && !opened) {
            opened = true;
            setRelaysConnected(true);
          }
          return ok;
        }))
      );
      connectedCount = results.filter(Boolean).length;

      clearTimeout(timeout);

      // The relays the people you follow publish to, as they were last
      // worked out. Opened here rather than waiting for the feed to ask,
      // so the first thing read already reaches them; the feed refreshes
      // the choice itself once it knows who is followed.
      void NostrCore.connectRememberedOutboxRelays();

      // Where this account says it reads and writes (NIP-65): its own list is
      // its own configuration, and a client that ignores it is reading a
      // different person than everyone else is.
      void NostrCore.adoptOwnRelayList();

      // Nothing is published about this account's own relays on starting up.
      // A relay list that lives on relays this browser does not read looks
      // exactly like no list at all, and publishing on that assumption
      // replaced somebody's own. Settings offers it as something to ask for.

      // Clean up any stale relay configs that don't have active relays
      relayPool.cleanupStaleConfigs();

      setRelaysConnected(true);

      const status = relayPool.getStatus();
      const actualConnected = Array.from(status.values()).filter(v => v).length;
      console.log(`[App] Relay initialization complete: ${actualConnected}/${allRelayUrls.length} connected`);
    };

    // Anonymous visitors need the relays too — that is where the stream and
    // its chat come from
    if (isLoggedIn || browsingAnonymously) {
      console.log('[App] Initializing relays');
      initializeRelays();
    }

    return () => {
      // Cleanup on unmount
      // getRelayPool().closeAll();
    };
  }, [isLoggedIn, browsingAnonymously]);

  // Background tabs get their relay WebSockets closed/throttled by the
  // browser. Without this, returning to the tab shows a stale "N new
  // posts"/notification badge that needs a couple of polls to actually
  // load, since the underlying sockets are dead until something reconnects
  // them. Reconnect proactively the moment the tab becomes visible again.
  useEffect(() => {
    if (!isLoggedIn) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        getRelayPool().refreshConnectionStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [isLoggedIn]);

  // A WebSocket can go "zombie" — the browser still reports readyState
  // OPEN, but the server (or an idle proxy in between) silently dropped it
  // long ago with no close handshake — especially over a long-running SPA
  // session that never does a full page reload. This alone is why "note
  // not found, refresh the page, note loads fine" happens: a hard refresh
  // always gets fresh sockets, staying in the app doesn't. Periodically
  // re-validate every relay while the tab is visible, on top of the
  // visibilitychange check above, instead of only ever revisiting this at
  // tab-switch time.
  useEffect(() => {
    if (!isLoggedIn) return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        getRelayPool().refreshConnectionStatus();
      }
    }, 90000);
    return () => clearInterval(interval);
  }, [isLoggedIn]);

  // Load the logged-in user's own profile (for the header avatar) —
  // instant from cache if we have it, refreshed once relays connect
  useEffect(() => {
    if (!relaysConnected || !publicKey) return;
    let cancelled = false;
    NostrCore.fetchUserProfile(publicKey).then(profile => {
      if (!cancelled && profile) setOwnProfile(profile);
    });
    return () => { cancelled = true; };
  }, [relaysConnected, publicKey]);

  // Re-sync from cache on every navigation — cheap and picks up a profile
  // picture you just changed on the Edit Profile form without a reload
  useEffect(() => {
    if (!publicKey) return;
    const cached = EventCache.getProfile(publicKey);
    if (cached) setOwnProfile(cached);
  }, [location.pathname, publicKey]);

  // Poll for the unread notification badge — skipped while the
  // Notifications page itself is open, since it manages the count directly
  useEffect(() => {
    if (!isLoggedIn || !relaysConnected || !publicKey || location.pathname === '/notifications') return;

    const refreshUnread = async () => {
      try {
        const fetched = await NotificationCore.fetchNotifications(publicKey, 50);
        // This poll already holds exactly what the Notifications page shows,
        // so it fills that cache too — otherwise opening the page re-fetched
        // everything and showed a spinner for a badge you'd just seen. Merged
        // rather than written over: this runs every 30 seconds, and one thin
        // answer from the relays would otherwise erase the history.
        const merged = dropMuted(cacheNotifications(publicKey, fetched));
        // The badge counts what the page would show. Someone who has asked
        // not to hear from strangers should not be sent to a page by a
        // number made of them.
        const counted = notificationsFromFollowsOnly()
          ? dropStrangers(merged, new Set(NostrCore.getCachedFollowedAccounts()))
          : merged;
        setUnreadNotifications(NotificationStore.countUnread(publicKey, counted));
      } catch (error) {
        console.error('Failed to refresh notification badge:', error);
      }
    };

    refreshUnread();
    const interval = setInterval(refreshUnread, 30000);
    return () => clearInterval(interval);
  }, [isLoggedIn, relaysConnected, publicKey, location.pathname]);

  // Poll for the unread message badge — skipped while Messages is open,
  // since it manages last-seen markers directly
  useEffect(() => {
    if (!isLoggedIn || !relaysConnected || !publicKey || location.pathname.startsWith('/messages')) return;

    const refreshUnread = async () => {
      try {
        const messages = await DirectMessageCore.fetchMessages(publicKey, 500, true);
        NostrCore.judgeMessages(messages);
        // Somebody muted should not be able to light the badge either
        const conversations = DirectMessageCore.groupConversations(
          DirectMessageCore.dropMuted(messages, publicKey)
        );
        setUnreadMessages(DirectMessageStore.countUnread(publicKey, conversations));
      } catch (error) {
        console.error('Failed to refresh message badge:', error);
      }
    };

    refreshUnread();
    const interval = setInterval(refreshUnread, 30000);
    return () => clearInterval(interval);
  }, [isLoggedIn, relaysConnected, publicKey, location.pathname]);

  const handleLogin = (privkey: string) => {
    try {
      let pubkey: string;

      if (privkey === '__extension__' || privkey === '__signer__') {
        // The signer holds the key; only the public key was stored for us
        pubkey = CredentialManager.getPublicKey() || '';
        if (!pubkey) {
          alert(t('Signer login failed: could not retrieve public key'));
          return;
        }
      } else {
        // Manual mode - get public key from private key
        pubkey = NostrCrypto.getPublicKey(privkey);
        CredentialManager.storePrivateKey(privkey);
        CredentialManager.storePublicKey(pubkey);
      }

      setPublicKey(pubkey);
      setIsLoggedIn(true);
      // No navigation on purpose: the login screen stands in for the routes
      // instead of living at its own URL, so the address bar still holds
      // wherever the visitor was headed. Sending them to the home feed threw
      // away every link they had followed to get here.
    } catch (error) {
      alert(t('Invalid private key or extension login failed'));
    }
  };

  const handleLogout = () => {
    // Logging out of one account leaves the others this browser knows
    const leaving = CredentialManager.getPublicKey();
    if (leaving) forgetAccount(leaving);
    const next = listAccounts()[0];
    if (next) {
      clearBunkerSession();
      // Cleared first, or switching would put this account back on the list
      CredentialManager.clear();
      switchToAccount(next);
      window.location.assign('/');
      return;
    }
    CredentialManager.clear();
    // The pairing with a remote signer is a credential too — leaving it
    // behind would keep this browser able to ask for signatures
    clearBunkerSession();
    getRelayPool().closeAll();
    // Nothing to clear here: the home feed and recent-searches caches are
    // keyed per-pubkey (see HomePage/SearchPage) and the global feed cache
    // is intentionally shared — it's the same public content for everyone.
    setIsLoggedIn(false);
    setPublicKey('');
    navigate('/');
  };

  const navigateToProfile = (pubkey: string) => {
    navigate(`/p/${encodeNpubParam(pubkey)}`);
  };

  const navigateToNote = (noteId: string) => {
    navigate(`/e/${encodeNoteParam(noteId)}`);
  };

  const navigateToTopic = (topic: string) => {
    navigate(`/search?topic=${encodeURIComponent(topic)}`);
  };

  const navigateToMessages = (recipient?: string) => {
    navigate(recipient ? `/messages/${encodeNpubParam(recipient)}` : '/messages');
  };

  if (!isLoggedIn && !publicPage) {
    return <LoginPage onLogin={handleLogin} />;
  }

  const callbacks: RouteCallbacks = {
    relaysConnected,
    publicKey,
    onNavigateToProfile: navigateToProfile,
    onNavigateToNote: navigateToNote,
    onNavigateToTopic: navigateToTopic,
    onNavigateToMessages: navigateToMessages,
    onMarkNotificationsRead: () => setUnreadNotifications(0),
    onMarkMessagesRead: () => setUnreadMessages(0)
  };

  return (
    <div className="app">
      {!poppedOutChat && <header className="app-header">
        <div className={`header-content ${navCollapsed ? 'nav-collapsed' : ''}`} ref={headerRef}>
          <h1 className="app-title" ref={titleRef}><RazrWordmark height={26} /></h1>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={navOpen}
            aria-label={t("Menu")}
            onClick={() => setNavOpen(open => !open)}
          >
            {navOpen ? '✕' : '☰'}
            {/* Unread counts live inside the menu, so surface that there's
                something in there while it's closed */}
            {!navOpen && unreadNotifications + unreadMessages > 0 && (
              <span className="nav-toggle-dot" />
            )}
          </button>
          <nav className={`header-nav ${navOpen ? 'open' : ''}`} ref={navRef}>
            {/* Everything but Live wants an account, so without one they are
                links to the login screen and nothing more */}
            {!browsingAnonymously && (
              <Link to="/" className={`nav-btn ${location.pathname === '/' ? 'active' : ''}`}>
                {t("Home")}
              </Link>
            )}
            <Link to="/live" className={`nav-btn ${location.pathname.startsWith('/live') ? 'active' : ''}`}>
              {t("Live")}
            </Link>
            {/* Not startsWith('/s') — that is also /search and /settings */}
            <Link
              to="/s"
              className={`nav-btn ${location.pathname === '/s' || location.pathname.startsWith('/s/') || location.pathname.startsWith('/groups') ? 'active' : ''}`}
            >
              {t("Groups")}
            </Link>
            {!browsingAnonymously && <>
            <Link to="/search" className={`nav-btn ${location.pathname === '/search' ? 'active' : ''}`}>
              {t("Search")}
            </Link>
            <Link
              to="/notifications"
              className={`nav-btn nav-btn-icon ${location.pathname === '/notifications' ? 'active' : ''}`}
            >
              <BellIcon /> {t("Notifications")}
              {unreadNotifications > 0 && (
                <span className="nav-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>
              )}
            </Link>
            <Link
              to="/messages"
              className={`nav-btn nav-btn-icon ${location.pathname.startsWith('/messages') ? 'active' : ''}`}
            >
              <MessageIcon /> {t("Messages")}
              {unreadMessages > 0 && (
                <span className="nav-badge">{unreadMessages > 99 ? '99+' : unreadMessages}</span>
              )}
            </Link>
            <Link
              to="/settings/relays"
              className={`nav-btn nav-btn-icon ${location.pathname.startsWith('/settings') ? 'active' : ''}`}
            >
              <SettingsIcon /> {t("Settings")}
            </Link>
            </>}
          </nav>
          <div className="header-right" ref={rightRef}>
            {/* The project asking for support: its page shows who already
                has, and is where the zap is sent from */}
            <Link
              to="/supporters"
              className="btn btn-secondary btn-small btn-with-icon header-tip-btn"
              title={t("Support RAZR and see who already does")}
            >
              <ZapIcon /> {t("Tip RAZR")}
            </Link>
            {browsingAnonymously ? (
              <Link to="/" className="btn btn-primary btn-small">{t("Log in")}</Link>
            ) : (
              <>
                <Link
                  to={`/p/${encodeNpubParam(publicKey)}`}
                  className={`header-avatar-link ${location.pathname.startsWith('/p/') ? 'active' : ''}`}
                  title={t("Your profile")}
                >
                  {ownProfile?.picture ? (
                    <img src={ownProfile.picture} alt="" className="header-avatar" />
                  ) : (
                    <div className="header-avatar-placeholder">
                      {(ownProfile?.display_name || ownProfile?.name || '?').charAt(0).toUpperCase()}
                    </div>
                  )}
                </Link>
                <AccountMenu />
                <button className="logout-btn" onClick={handleLogout}>
                  {t("Logout")}
                </button>
              </>
            )}
          </div>
        </div>
      </header>}

      <main className={`app-main ${poppedOutChat ? 'bare' : ''}`} ref={mainRef}>
        <Routes>
          <Route
            path="/"
            element={
              <HomePage
                relaysConnected={relaysConnected}
                onNavigateToProfile={navigateToProfile}
                onNavigateToNote={navigateToNote}
                onNavigateToTopic={navigateToTopic}
              />
            }
          />
          <Route path="/p/:npub" element={<ProfileRoute {...callbacks} />} />
          <Route path="/e/:noteId" element={<NoteRoute {...callbacks} />} />
          <Route path="/a/:naddr" element={<ArticleRoute {...callbacks} />} />
          <Route path="/search" element={<SearchRoute {...callbacks} />} />
          <Route path="/live" element={<LivePage relaysConnected={relaysConnected} />} />
          <Route
            path="/supporters"
            element={<SupportersPage relaysConnected={relaysConnected} onNavigateToProfile={navigateToProfile} />}
          />
          {/* A server has an address of its own, and so does a group on it.
              Short, because these are addresses people paste to each other. */}
          <Route path="/s" element={<GroupsRoute {...callbacks} />} />
          <Route path="/s/:server" element={<GroupsRoute {...callbacks} />} />
          <Route path="/s/:server/:groupId" element={<GroupsRoute {...callbacks} />} />
          {/* A community nobody hosts has no server in its address — it is
              known by its own id, and the keys to read it live on the device */}
          <Route path="/c/:communityId" element={<GroupsRoute {...callbacks} />} />
          {/* What was handed out before the address got shorter */}
          <Route path="/groups" element={<Navigate to="/s" replace />} />
          <Route path="/groups/:server" element={<GroupsRoute {...callbacks} />} />
          <Route path="/groups/:server/:groupId" element={<GroupsRoute {...callbacks} />} />
          <Route path="/live/:naddr" element={<LiveStreamRoute {...callbacks} />} />
          <Route path="/live/:naddr/with/:other" element={<LiveTogetherRoute {...callbacks} />} />
          <Route path="/live/:naddr/chat" element={<LiveChatRoute {...callbacks} />} />
          <Route path="/live/:naddr/viewers" element={<LiveViewersRoute {...callbacks} />} />
          <Route path="/live/:naddr/zappers" element={<LiveZappersRoute {...callbacks} />} />
          <Route
            path="/notifications"
            element={
              <NotificationsPage
                onNavigateToStream={(kind, pubkey, identifier) =>
                  navigate(`/live/${encodeLiveNaddr(kind, pubkey, identifier)}`)}
                pubkey={publicKey}
                relaysConnected={relaysConnected}
                onNavigateToProfile={navigateToProfile}
                onNavigateToNote={navigateToNote}
                onMarkRead={callbacks.onMarkNotificationsRead}
              />
            }
          />
          <Route path="/messages" element={<MessagesRoute {...callbacks} />} />
          <Route path="/messages/:npub" element={<MessagesRoute {...callbacks} />} />
          <Route path="/settings" element={<Navigate to="/settings/relays" replace />} />
          <Route path="/settings/relays" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="/settings/backup" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="/settings/media" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="/settings/muted" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="/settings/bots" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="/settings/wallet" element={<SettingsPage relaysConnected={relaysConnected} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      {isLoggedIn && <ExtensionSync />}
      <Toaster />

      {awaitingSignature > 0 && (
        <div className="signing-banner">
          ⏳ Waiting for Amber to approve{awaitingSignature > 1 ? ` ${awaitingSignature} requests` : ''}…
        </div>
      )}

      {showBackToTop && (
        <button
          className="back-to-top-btn"
          onClick={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          title={t("Back to top")}
        >
          ↑
        </button>
      )}

      {location.pathname === '/' && (
        <button
          className="compose-fab"
          onClick={() => setShowComposeFab(true)}
          title={t("New post")}
        >
          +
        </button>
      )}

      {showComposeFab && (
        <ComposeModal
          title={t("New post")}
          onClose={() => setShowComposeFab(false)}
          onPublished={() => setShowComposeFab(false)}
        />
      )}
    </div>
  );
}

export default App;
