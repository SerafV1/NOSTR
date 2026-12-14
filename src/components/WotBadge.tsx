import React from 'react';
import { useWotScore, wotFromReference } from '../nostr/wot';
import { CredentialManager } from '../nostr/crypto';
import { t, tn } from '../i18n';

/**
 * How many of the people you follow follow this one (see nostr/wot).
 * Nothing at all while it is being worked out, or for yourself.
 */
const WotBadge: React.FC<{ pubkey: string; long?: boolean }> = ({ pubkey, long }) => {
  const score = useWotScore(pubkey);
  if (score === null || pubkey === CredentialManager.getPublicKey()) return null;
  const level = score === 0 ? 'none' : score < 3 ? 'low' : score < 10 ? 'mid' : 'high';
  // Judged by a known network while this account follows too few to judge by
  const reference = wotFromReference();
  const meaning = score === 0
    ? (reference ? t('No well-known nostr user follows them') : t('Nobody you follow follows them'))
    : reference
      ? tn('Followed by {count} well-known nostr user', 'Followed by {count} well-known nostr users', score)
      : tn('Followed by {count} person you follow', 'Followed by {count} people you follow', score);
  // Named for what it is, so the number is not mistaken for a follower count
  const title = `${t('Web of Trust score')}: ${score} — ${meaning}`;
  return (
    <span className={`wot-badge wot-${level}`} title={title}>
      {long ? <><strong>WoT {score}</strong> · {meaning}</> : `◆ ${score}`}
    </span>
  );
};

export default WotBadge;
