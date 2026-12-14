import React, { useEffect, useRef, useState } from 'react';
import { NostrCore } from '../nostr/core';
import { useRoomPresence } from '../hooks/useRoomPresence';
import { useServiceViewers } from '../hooks/useServiceViewers';
import { VIEWER_COUNT_KIND, viewerCounterPubkey } from '../nostr/countRelay';
import { useReloadOnNewBuild } from '../hooks/useReloadOnNewBuild';
import { CredentialManager } from '../nostr/crypto';
import {
  encodeHostParam,
  liveEventAddress,
  parseLiveEvent,
  readdressed
} from '../utils/liveStream';
import { EVENT_KINDS } from '../types';
import { usePageMeta } from '../hooks/usePageMeta';
import { t } from '../i18n';

/** How long after speaking someone still counts as being in the chat */
const PRESENT_FOR_MS = 10 * 60 * 1000;

interface LiveViewersPageProps {
  kind: number;
  pubkey: string;
  identifier: string;
  relaysConnected: boolean;
}

/**
 * Nothing but the viewer count, for pasting into OBS as a browser source
 * beside the chat. The number is the one the streamer's own software
 * publishes on the live event (NIP-53 `current_participants`), which it
 * republishes as the count changes — so this only has to listen.
 *
 * `?transparent=1` clears the background, `?bold=1` sets it heavier.
 */
const LiveViewersPage: React.FC<LiveViewersPageProps> = ({
  kind,
  pubkey,
  identifier,
  relaysConnected
}) => {
  usePageMeta({ title: t('Viewers'), noindex: true });
  // Left running in OBS for days at a time, so it picks up a new build on
  // its own rather than showing yesterday's code until somebody refreshes
  useReloadOnNewBuild();

  const params = new URLSearchParams(window.location.search);
  const [transparent, setTransparent] = useState(() => params.get('transparent') === '1');
  const [bold, setBold] = useState(() => params.get('bold') === '1');
  const [published, setPublished] = useState<number | null>(null);
  /**
   * Whoever presents. On a platform-published stream the account that signed
   * the event is the platform, and a link built on it carries the platform's
   * npub — which is not the address this broadcaster wants in OBS.
   */
  const [host, setHost] = useState(pubkey);
  /** Where the stream is served from, and whether it is running */
  const [served, setServed] = useState<{ service: string; live: boolean } | null>(null);
  /** People who have published that they are watching this (NIP-53) */
  const watching = useRoomPresence(liveEventAddress(kind, pubkey, identifier), relaysConnected);
  /** When the copy the number came from was published, so an older one cannot replace it */
  const latestAt = useRef(0);
  // Everyone heard from in the chat lately — a number that moves on its own,
  // for streams whose broadcaster publishes no count
  const [inChat, setInChat] = useState(0);
  const chatSeen = useRef<Map<string, number>>(new Map());
  const [copied, setCopied] = useState(false);
  // The window OBS loads is signed out; the controls belong in the
  // streamer's own window, or they would be captured with the number
  const readOnly = !CredentialManager.isLoggedIn();

  useEffect(() => {
    if (!relaysConnected) return;
    let cancelled = false;

    const readCount = (event: Parameters<typeof parseLiveEvent>[0]) => {
      // Same guard as the stream page: a broadcaster may run several streams,
      // and a relay that ignores the 'd' filter would answer with the wrong one
      if (event.pubkey !== pubkey) return;
      if (event.tags.find(t => t[0] === 'd')?.[1] !== identifier) return;

      // Every relay answers with the copy it holds, and they are not all
      // at the same revision — one was measured 8 minutes behind another,
      // with a count two viewers lower. Whichever arrives last would
      // otherwise win, which is how this sat on a stale number (0, from
      // when the stream opened) while the broadcaster's own site showed
      // the current one.
      const at = event.created_at || 0;
      if (at < latestAt.current) return;

      const parsed = parseLiveEvent(event);
      if (parsed.hostPubkey) setHost(parsed.hostPubkey);
      setServed({ service: parsed.service, live: parsed.status === 'live' });
      if (!cancelled && parsed.currentParticipants !== undefined) {
        latestAt.current = at;
        setPublished(parsed.currentParticipants);
      }
    };

    // The chat this counts from lands wherever the people talking write to,
    // which need not be anywhere this app reads
    void NostrCore.connectStreamRelays().catch(() => []);

    const refetch = async () => {
      const event = await NostrCore.fetchEventByAddress(kind, pubkey, identifier);
      if (event) readCount(event);
    };
    refetch();

    // A live event is replaceable and gets republished as the count moves —
    // about once a minute on the broadcasters that publish one at all — so
    // the newest one to arrive is the current number.
    const subId = NostrCore.subscribeLive(
      [{ kinds: [EVENT_KINDS.LIVE_EVENT], authors: [pubkey], '#d': [identifier] }],
      readCount
    );

    // A safety net under the subscription: a relay that drops the socket, or
    // never pushes the newer version of a replaceable event, would otherwise
    // freeze the number for the rest of the stream
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') refetch();
    }, 30000);

    // Anyone talking counts as present, which is a number that moves between
    // those republishes — and the only one at all for a stream that
    // publishes none
    const countPresent = () => {
      const cutoff = Date.now() - PRESENT_FOR_MS;
      for (const [author, at] of chatSeen.current) {
        if (at < cutoff) chatSeen.current.delete(author);
      }
      setInChat(chatSeen.current.size);
    };

    const chatSub = NostrCore.subscribeLive(
      [{
        kinds: [EVENT_KINDS.LIVE_CHAT_MESSAGE],
        '#a': [`${kind}:${pubkey}:${identifier}`],
        // Only the window that counts as present — a subscription without
        // this replays the whole chat, and everyone who ever spoke would be
        // counted as here now
        since: Math.floor((Date.now() - PRESENT_FOR_MS) / 1000)
      }],
      (event) => {
        // Stamped with when it was said, not when it reached us, or replayed
        // history would all look like it just arrived
        chatSeen.current.set(event.pubkey, (event.created_at || 0) * 1000);
        countPresent();
      }
    );

    // Presence goes stale: someone who spoke ten minutes ago has moved on
    const prune = setInterval(countPresent, 15000);

    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(prune);
      NostrCore.unsubscribeLive(subId);
      NostrCore.unsubscribeLive(chatSub);
    };
  }, [kind, pubkey, identifier, relaysConnected]);

  /**
   * What to show: the broadcaster's own number, since it counts everyone
   * watching rather than only those who say something — but never less than
   * the number of people talking in the chat.
   *
   * Measured on a stream with people in it: the event said
   * `current_participants: 0` in its newest copy on every relay that had it,
   * while the broadcaster's own page showed two. A published nought while a
   * chat is going is not a count of the room; it is a number that has not
   * been kept up.
   *
   * A nought with nobody talking is still a nought, though — it is only the
   * absence of any number at all that shows as a dash, and turning a
   * published nought into one put a bare line where the count belongs.
   */
  // The server's own count, readable by the broadcaster only: the pop-up
  // opened from their stream page, not the signed-out copy inside OBS
  const serverCount = useServiceViewers(
    served?.service, identifier, [host, pubkey], !!served?.live, 4000, liveEventAddress(kind, pubkey, identifier)
  );

  /**
   * The same number inside OBS, which is signed out and cannot ask the
   * server: the broadcaster's own window passes it on, signed with a key
   * named in this widget's link (see nostr/countRelay).
   */
  const counter = params.get('counter');
  const [relayed, setRelayed] = useState<{ n: number; at: number } | null>(null);
  useEffect(() => {
    if (!counter || !/^[0-9a-f]{64}$/.test(counter) || !relaysConnected) return;
    const address = liveEventAddress(kind, pubkey, identifier);
    const sub = NostrCore.subscribeLive(
      [{ kinds: [VIEWER_COUNT_KIND], authors: [counter], '#a': [address] }],
      event => {
        const n = Number(event.tags.find(t => t[0] === 'viewers')?.[1]);
        if (Number.isFinite(n)) setRelayed({ n, at: Date.now() });
      }
    );
    // Gone quiet — the broadcaster's window was closed — and it no longer counts
    const stale = setInterval(() => {
      setRelayed(current => (current && Date.now() - current.at > 2 * 60 * 1000 ? null : current));
    }, 30000);
    return () => { NostrCore.unsubscribeLive(sub); clearInterval(stale); };
  }, [counter, kind, pubkey, identifier, relaysConnected]);

  const present = Math.max(inChat, watching.length, serverCount ?? 0, relayed?.n ?? 0);
  const viewers = published !== null ? Math.max(published, present) : (present || null);

  useEffect(() => {
    if (!transparent) return;
    document.documentElement.classList.add('chat-overlay');
    return () => document.documentElement.classList.remove('chat-overlay');
  }, [transparent]);

  const search = (opts: { transparent: boolean; bold: boolean }) => {
    const chosen = new URLSearchParams();
    if (opts.transparent) chosen.set('transparent', '1');
    if (opts.bold) chosen.set('bold', '1');
    // The broadcaster's window passes the server's count on under this key;
    // the link carries it so the copy in OBS knows whom to believe
    const passer = readOnly ? counter : viewerCounterPubkey();
    if (passer) chosen.set('counter', passer);
    const query = chosen.toString();
    return query ? `?${query}` : '';
  };

  // Always the broadcaster's address, never this one broadcast's — see
  // LiveChatPage
  const widgetPath = readdressed(window.location.pathname, encodeHostParam(host));

  const choose = (opts: { transparent: boolean; bold: boolean }) => {
    setTransparent(opts.transparent);
    setBold(opts.bold);
    window.history.replaceState({}, '', widgetPath + search(opts));
  };

  const copyLink = async () => {
    const url = `${window.location.origin}${widgetPath}${search({ transparent, bold })}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt(t('Copy this address:'), url);
    }
  };

  return (
    <div
      className={[
        'live-viewers-page',
        transparent ? 'transparent' : '',
        bold ? 'bold-text' : ''
      ].filter(Boolean).join(' ')}
    >
      <div className="live-viewers-count">
        <span className="live-viewers-eye">👁</span>
        <span className="live-viewers-number">
          {viewers === null ? '—' : viewers.toLocaleString()}
        </span>
      </div>

      {!readOnly && (
        <div className="live-viewers-controls">
          <label>
            <input
              type="checkbox"
              checked={transparent}
              onChange={(e) => choose({ transparent: e.target.checked, bold })}
            />
            {t("Transparent")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={bold}
              onChange={(e) => choose({ transparent, bold: e.target.checked })}
            />
            {t("Bold")}
          </label>
          <button type="button" className="live-chat-obs-btn" onClick={copyLink}>
            {copied ? '✓ Copied' : '🔗 Copy link'}
          </button>
        </div>
      )}

      {!readOnly && (
        <p className="live-viewers-note">
          {published !== null && published >= inChat
            ? t('The broadcaster publishes this number, and republishes it about once a minute — it follows here as soon as it changes.')
            : viewers !== null
              ? `This is how many people are in the chat or have said they are watching${
                  published !== null ? ` — the broadcaster's own count says ${published}` : ', since this broadcaster publishes no count'
                }.`
              : t('Waiting for a number: this broadcaster publishes no viewer count, and nobody has spoken in the chat yet.')}
        </p>
      )}
    </div>
  );
};

export default LiveViewersPage;
