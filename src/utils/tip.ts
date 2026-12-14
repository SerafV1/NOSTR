/**
 * Where a tip for RAZR goes: the project's own wallet and nostr account,
 * not one person's. The account is the one coinos made for the wallet, so
 * the receipts coinos publishes name it, and the supporters page can be read
 * straight off the relays.
 */
export const TIP_ADDRESS = 'razr@coinos.io';
export const TIP_PUBKEY = '407c930d3fec6e981d093f2dc2694ab3845e00826fec2e44782faab5a62d411e';

/** Whoever writes RAZR: whose follows stand in for RAZR's while that list is empty */
export const DEV_PUBKEY = '5eb2c642d40a58795422121625be7fbe47e8901485a1a8bc01e1907b8aea0a9b';

/**
 * A known network to judge by, for an account with too few follows of its
 * own: whoever the RAZR account follows, or while that is nobody, whoever
 * its author follows.
 */
export async function referenceFollows(
  followingOf: (pubkey: string) => Promise<string[]>
): Promise<string[]> {
  const razr = await followingOf(TIP_PUBKEY).catch(() => [] as string[]);
  if (razr.length > 0) return razr;
  return followingOf(DEV_PUBKEY).catch(() => [] as string[]);
}
