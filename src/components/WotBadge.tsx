import React from 'react';
import { useWotScore, wotFromReference } from '../nostr/wot';
import { CredentialManager } from '../nostr/crypto';

/**
 * How many of the people you follow follow this one (see nostr/wot).
 * Nothing at all while it is being worked out, or for yourself.
 */
const WotBadge: React.FC<{ pubkey: string; long?: boolean }> = ({ pubkey, long }) => {
  const score = useWotScore(pubkey);
  if (score === null || pubkey === CredentialManager.getPublicKey()) return null;
  const level = score === 0 ? 'none' : score < 3 ? 'low' : score < 10 ? 'mid' : 'high';
  // Judged by a known network while this account follows too few to judge by
  const who = wotFromReference()
    ? { one: 'well-known nostr user', many: 'well-known nostr users', none: 'No well-known nostr user follows them' }
    : { one: 'person you follow', many: 'people you follow', none: 'Nobody you follow follows them' };
  const meaning = score === 0 ? who.none : `Followed by ${score} ${score === 1 ? who.one : who.many}`;
  // Named for what it is, so the number is not mistaken for a follower count
  const title = `Web of Trust score: ${score} — ${meaning.charAt(0).toLowerCase()}${meaning.slice(1)}`;
  return (
    <span className={`wot-badge wot-${level}`} title={title}>
      {long ? <><strong>WoT {score}</strong> · {meaning}</> : `◆ ${score}`}
    </span>
  );
};

export default WotBadge;
