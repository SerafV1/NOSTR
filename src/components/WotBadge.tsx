import React from 'react';
import { useWotScore } from '../nostr/wot';
import { CredentialManager } from '../nostr/crypto';

/**
 * How many of the people you follow follow this one (see nostr/wot).
 * Nothing at all while it is being worked out, or for yourself.
 */
const WotBadge: React.FC<{ pubkey: string; long?: boolean }> = ({ pubkey, long }) => {
  const score = useWotScore(pubkey);
  if (score === null || pubkey === CredentialManager.getPublicKey()) return null;
  const level = score === 0 ? 'none' : score < 3 ? 'low' : score < 10 ? 'mid' : 'high';
  const title = score === 0
    ? 'Nobody you follow follows them'
    : `Followed by ${score} ${score === 1 ? 'person' : 'people'} you follow`;
  return (
    <span className={`wot-badge wot-${level}`} title={title}>
      {long ? title : `◆ ${score}`}
    </span>
  );
};

export default WotBadge;
