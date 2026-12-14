/**
 * Text that reaches t() through a variable rather than written inside the
 * call, listed so the translation tables are built with it too (see
 * scripts/i18n). Not imported by the app.
 */
export const EXTRA_KEYS = [
  // Notification verbs and what they are about (NotificationsPage)
  'replied to your note', 'mentioned you', 'reacted to', 'reposted', 'zapped you',
  'tagged you in a stream chat', 'started following you', 'stopped following you',
  'your note', 'your profile', 'your article', 'your stream', 'your message in a stream',
  // What an extension is being asked for (utils/toast)
  'sign-in', 'signature', 'encryption', 'decryption', 'request',
  // Why a bot was hidden (nostr/botMute), shown in Settings → Bots
  'no profile, replies with links', 'disguised letters, replies with links', 'wallet / airdrop scam replies',
  'advertising mentions', 'no profile, messages with links', 'disguised letters, messages with links',
  'wallet / airdrop scam messages'
];
