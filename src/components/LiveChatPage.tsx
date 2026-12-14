import React, { useEffect, useState } from 'react';
import LiveChatPanel from './LiveChatPanel';
import {
  encodeHostParam,
  liveEventAddress,
  parseLiveEvent,
  readdressed
} from '../utils/liveStream';
import { CredentialManager } from '../nostr/crypto';
import { NostrCore } from '../nostr/core';
import { useReloadOnNewBuild } from '../hooks/useReloadOnNewBuild';
import { usePageMeta } from '../hooks/usePageMeta';
import { t } from '../i18n';

interface LiveChatPageProps {
  kind: number;
  relaysConnected: boolean;
  pubkey: string;
  identifier: string;
  onNavigateToProfile: (pubkey: string) => void;
  onNavigateToNote: (noteId: string) => void;
  onNavigateToTopic?: (topic: string) => void;
}

/**
 * The stream's chat on its own, for a window you keep beside the video —
 * a second screen, half a desktop, or an OBS browser source. Nothing else is
 * on the page, so it stays readable at the width a chat window actually gets.
 *
 * `?transparent=1` drops the background, for laying the chat over the video
 * in a stream overlay.
 */
const LiveChatPage: React.FC<LiveChatPageProps> = ({
  kind,
  pubkey,
  identifier,
  relaysConnected,
  onNavigateToProfile,
  onNavigateToNote,
  onNavigateToTopic
}) => {
  usePageMeta({ title: t('Chat'), noindex: true });
  // Left running in OBS for days at a time, so it picks up a new build on
  // its own rather than showing yesterday's code until somebody refreshes
  useReloadOnNewBuild();

  const params = new URLSearchParams(window.location.search);
  const [transparent, setTransparent] = useState(() => params.get('transparent') === '1');
  // Over a moving picture, heavier text carries better
  const [bold, setBold] = useState(() => params.get('bold') === '1');
  // Who runs the stream, so this window honours its mute list too — and
  // offers it, if the person watching here is the one who runs it. Without
  // this the popped-out chat, the one an overlay actually shows, ignored
  // every moderation decision made on the page it came from.
  const [owners, setOwners] = useState<string[]>([pubkey]);
  // In an overlay nobody can type, and the box would only take up room
  const readOnly = !CredentialManager.isLoggedIn();
  // The window OBS itself loads: signed out and transparent. There the header
  // has no business being on screen — it would be captured with the chat.
  const isOverlaySource = readOnly && transparent;
  // Whatever is on screen is what OBS will show, so the address handed over
  // carries the same choice
  const search = (opts: { transparent: boolean; bold: boolean }) => {
    const chosen = new URLSearchParams();
    if (opts.transparent) chosen.set('transparent', '1');
    if (opts.bold) chosen.set('bold', '1');
    const query = chosen.toString();
    return query ? `?${query}` : '';
  };

  /**
   * The address this window hands out. Always the broadcaster's, never this
   * one broadcast's: a stream gets a new `d` tag every time it starts, so an
   * address built on one is a link that has to be pasted into OBS again
   * tomorrow. There used to be a choice about it, which was a choice nobody
   * wanted to get wrong at the start of a stream.
   */
  // Whoever presents, not whoever signed: `owners` holds both, the second
  // being the host read off the live event
  const widgetPath = readdressed(window.location.pathname, encodeHostParam(owners[1] || pubkey));

  const obsLink = readOnly
    ? undefined
    : `${window.location.origin}${widgetPath}${search({ transparent, bold })}`;

  // Kept in the address so a reload — and the copied link — agree with what
  // is on screen
  const choose = (opts: { transparent: boolean; bold: boolean }) => {
    setTransparent(opts.transparent);
    setBold(opts.bold);
    window.history.replaceState({}, '', widgetPath + search(opts));
  };

  useEffect(() => {
    if (!relaysConnected) return;
    let cancelled = false;
    NostrCore.fetchEventByAddress(kind, pubkey, identifier).then(event => {
      // The presenter is not always the account that signed the event
      if (event && !cancelled) setOwners([pubkey, parseLiveEvent(event).hostPubkey]);
    });
    return () => { cancelled = true; };
  }, [kind, pubkey, identifier, relaysConnected]);

  // The page sits on several painted layers — body, the app shell, the
  // scrolling main — and every one of them has to be cleared or OBS gets a
  // solid rectangle. Marking the root element rather than matching upwards
  // with :has(), which OBS's embedded browser may be too old to support.
  useEffect(() => {
    if (!transparent) return;
    document.documentElement.classList.add('chat-overlay');
    return () => document.documentElement.classList.remove('chat-overlay');
  }, [transparent]);

  return (
  <div className={[
    'live-chat-page',
    transparent ? 'transparent' : '',
    bold ? 'bold-text' : '',
    isOverlaySource ? 'overlay-source' : ''
  ].filter(Boolean).join(' ')}>
    <LiveChatPanel
      address={liveEventAddress(kind, pubkey, identifier)}
      relaysConnected={relaysConnected}
      hideComposer={readOnly}
      owners={owners}
      identifier={identifier}
      obsLink={obsLink}
      transparent={readOnly ? undefined : transparent}
      bold={readOnly ? undefined : bold}
      onDisplayChange={readOnly ? undefined : choose}
      onNavigateToProfile={onNavigateToProfile}
      onNavigateToNote={onNavigateToNote}
      onNavigateToTopic={onNavigateToTopic}
    />
  </div>
  );
};

export default LiveChatPage;
