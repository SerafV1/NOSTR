import { CredentialManager } from './crypto';
import { NostrEventSigned, UserProfile } from '../types';

/**
 * Bots, kept out of sight without being muted one by one.
 *
 * NIP-24 lets an account say what it is: `"bot": true` in its profile. Reply
 * bots answer anything with a keyword in it, and each one had to be found
 * and muted by hand. Here any account that says it is a bot is hidden the
 * moment its profile is read, everywhere a mute already reaches: feeds,
 * threads, notifications, messages, stream chat.
 *
 * It stays in this browser and signs nothing — the nostr mute list is left
 * as it is, unless asked to take the bots in. Never someone you follow: a
 * news bot you chose to follow is not a nuisance. Any one bot can be let
 * through, and stays let through.
 */
interface BotSettings {
  enabled: boolean;
  /** Also names that call themselves a bot, for bots that do not say so in the profile */
  byName: boolean;
  /**
   * Accounts with no profile at all that reply or mention with a link. The
   * spam that actually arrives does not say it is a bot: four accounts with
   * no profile, eighty to a hundred and forty identical replies each, every
   * one a link to a fake airdrop under whatever note it lands on.
   */
  spam: boolean;
  /**
   * Also put each newly hidden one on the nostr mute list, so every client
   * hides it. That is a signature, and through an extension a prompt, so
   * it is asked for rather than assumed.
   */
  publish: boolean;
  /** pubkey → name when hidden, for the settings page */
  hidden: Record<string, string>;
  /** Let through by hand */
  allowed: string[];
  /** Why each was hidden, where it was not the profile saying so */
  why?: Record<string, string>;
}

const DEFAULTS: BotSettings = { enabled: true, byName: false, spam: true, publish: false, hidden: {}, allowed: [] };

const keyFor = (pubkey: string) => `razr_bot_mute_${pubkey}`;

let cached: { owner: string; settings: BotSettings } | null = null;

export function readBotSettings(): BotSettings {
  const owner = CredentialManager.getPublicKey() || '';
  if (cached && cached.owner === owner) return cached.settings;
  let settings = { ...DEFAULTS };
  try {
    const raw = localStorage.getItem(keyFor(owner));
    if (raw) settings = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    // Defaults, then
  }
  cached = { owner, settings };
  return settings;
}

function writeBotSettings(settings: BotSettings): void {
  const owner = CredentialManager.getPublicKey() || '';
  cached = { owner, settings };
  try {
    localStorage.setItem(keyFor(owner), JSON.stringify(settings));
  } catch {
    // Kept for this visit
  }
}

const NAMED_BOT = /(^|[^a-z])bot($|[^a-z])|bot$/i;

/** Whether this profile says it is a bot — in the NIP-24 field, or by name when asked */
export function looksLikeBot(profile: UserProfile, byName: boolean): boolean {
  const flag = (profile as UserProfile & { bot?: unknown }).bot;
  if (flag === true || flag === 'true') return true;
  if (!byName) return false;
  return [profile.name, profile.display_name].some(n => typeof n === 'string' && NAMED_BOT.test(n));
}

/** The bots hidden right now, to fold into the mute set */
export function hiddenBots(): string[] {
  const settings = readBotSettings();
  if (!settings.enabled) return [];
  const allowed = new Set(settings.allowed);
  return Object.keys(settings.hidden).filter(pk => !allowed.has(pk));
}

/**
 * Look at a profile as it arrives. True when it made a bot newly hidden, so
 * whatever is on screen can be told.
 */
export function noteProfile(profile: UserProfile, follows: () => string[]): boolean {
  const settings = readBotSettings();
  if (!settings.enabled || !profile?.pubkey) return false;
  if (profile.pubkey in settings.hidden || settings.allowed.includes(profile.pubkey)) return false;
  if (profile.pubkey === CredentialManager.getPublicKey()) return false;
  markHasProfile(profile.pubkey);
  if (!looksLikeBot(profile, settings.byName)) return false;
  if (follows().includes(profile.pubkey)) return false;
  writeBotSettings({
    ...settings,
    hidden: { ...settings.hidden, [profile.pubkey]: profile.display_name || profile.name || '' }
  });
  return true;
}

/**
 * Authors a profile fetch came back empty for. Kept for this visit only: a
 * relay that did not answer is not proof, so it is never stored.
 */
const profileless = new Set<string>();

export function markProfileless(pubkeys: string[]): void {
  for (const pubkey of pubkeys) profileless.add(pubkey);
}

export function markHasProfile(pubkey: string): void {
  profileless.delete(pubkey);
}

const LINK = /https?:\/\/\S+/i;

/**
 * A word written in Latin letters with a lookalike from another alphabet
 * slipped in — "EТhereum", "addresЅ", "qualifУ" — so a filter looking for
 * the word does not find it. A Serbian word is all Cyrillic or all Latin;
 * only something hiding mixes the two inside one word.
 */
const LOOKALIKE = /[\u0370-\u03FF\u0400-\u04FF\u0530-\u058F\u13A0-\u13FF]/;
const disguised = (text: string): boolean =>
  text.split(/[^\p{L}]+/u).some(word => /[A-Za-z]/.test(word) && LOOKALIKE.test(word));

/**
 * What the wallet-draining replies say, every one of them — in the
 * languages they turn up in. Only ever read together with a link, so a
 * word on its own here is not enough to hide anybody.
 */
const SCAM_PHRASES = [
  // English
  'airdrop', 'giveaway', 'eligib', 'qualif', 'allocation', 'reward pool', 'claim your',
  'wallet snapshot', 'distribution is live', 'verify your wallet', 'verify your on-chain',
  // German
  'belohnung', 'wallet verifizieren', 'wallet bestätigen', 'jetzt beanspruchen', 'berechtigt',
  'gratis-token', 'kostenlose token',
  // Spanish
  'recompensa', 'reclama tu', 'reclamar tu', 'verifica tu billetera', 'verifica tu cartera',
  'elegible', 'sorteo',
  // French
  'récompense', 'réclamez', 'réclamer votre', 'vérifiez votre portefeuille', 'éligible', 'distribution gratuite',
  // Portuguese
  'resgate', 'resgatar', 'verifique sua carteira', 'elegível', 'sorteio', 'recompensas',
  // Russian
  'аирдроп', 'эирдроп', 'раздача', 'вознаграждение', 'получите награду', 'проверьте кошелек',
  'проверьте кошелёк', 'бесплатные токены',
  // Ukrainian
  'аірдроп', 'ейрдроп', 'роздача', 'винагорода', 'отримайте нагороду', 'перевірте гаманець',
  'безкоштовні токени',
  // Chinese
  '空投', '领取', '奖励', '钱包验证', '验证钱包', '免费领取', '资格', '点开即可查看'
];
const SCAM = new RegExp(SCAM_PHRASES.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');

/**
 * A reply or mention with a link that is spam: from an account with no
 * profile, in disguised letters, or in the words the wallet scams use.
 * True when it made that account newly hidden.
 */
export function noteSpamEvent(event: NostrEventSigned, follows: () => string[]): boolean {
  const settings = readBotSettings();
  if (!settings.enabled || !settings.spam) return false;
  const author = event.pubkey;
  if (author in settings.hidden || settings.allowed.includes(author)) return false;
  if (author === CredentialManager.getPublicKey()) return false;
  if (event.kind !== 1 && event.kind !== 1111) return false;
  const text = event.content || '';
  // Aimed at somebody: a reply, a mention — not a note posted on its own
  if (!event.tags.some(t => t[0] === 'e' || t[0] === 'p')) return false;
  const link = LINK.test(text);
  // An advertisement that says so in its own tags, sent to you
  const advert = event.tags.some(t => t[0] === 't' && /^(ad|ads|advert|advertisement|promo|promotion|sponsored)$/i.test(t[1] || ''));

  const why = advert
    ? 'advertising mentions'
    : !link
      ? null
      : profileless.has(author)
        ? 'no profile, replies with links'
        : disguised(text)
          ? 'disguised letters, replies with links'
          : SCAM.test(text)
            ? 'wallet / airdrop scam replies'
            : null;
  if (!why) return false;
  if (follows().includes(author)) return false;
  writeBotSettings({
    ...settings,
    hidden: { ...settings.hidden, [author]: '' },
    why: { ...(settings.why || {}), [author]: why }
  });
  return true;
}

/**
 * A reply or mention with a link that the rules above let through, from
 * someone not followed and not yet looked at: worth a look at what else
 * the account has been saying.
 */
const lookedAt = new Set<string>();
export function worthLookingAt(event: NostrEventSigned, follows: () => string[]): boolean {
  const settings = readBotSettings();
  if (!settings.enabled || !settings.spam) return false;
  const author = event.pubkey;
  if (lookedAt.has(author) || author in settings.hidden || settings.allowed.includes(author)) return false;
  if (author === CredentialManager.getPublicKey()) return false;
  if (event.kind !== 1 && event.kind !== 1111) return false;
  if (!event.tags.some(t => t[0] === 'e' || t[0] === 'p')) return false;
  // Something a bot would bring: a link, a picture, or no face at all
  const carries = LINK.test(event.content || '')
    || event.tags.some(t => t[0] === 'imeta')
    || profileless.has(author);
  if (!carries) return false;
  if (follows().includes(author)) return false;
  lookedAt.add(author);
  return true;
}

/**
 * A private message nobody asked for: from someone not followed, in a
 * conversation you never wrote in. The same signs as a reply — a link
 * from an account with no profile, in disguised letters or in a wallet
 * scam's words — and a reply bot's pace in public gives it away too.
 * True when it made the sender newly hidden.
 */
export function noteSpamMessage(sender: string, text: string, follows: () => string[]): boolean {
  const settings = readBotSettings();
  if (!settings.enabled || !settings.spam) return false;
  if (sender in settings.hidden || settings.allowed.includes(sender)) return false;
  if (sender === CredentialManager.getPublicKey()) return false;
  if (!LINK.test(text)) return false;
  const why = profileless.has(sender)
    ? 'no profile, messages with links'
    : disguised(text)
      ? 'disguised letters, messages with links'
      : SCAM.test(text)
        ? 'wallet / airdrop scam messages'
        : null;
  if (!why || follows().includes(sender)) return false;
  writeBotSettings({
    ...settings,
    hidden: { ...settings.hidden, [sender]: '' },
    why: { ...(settings.why || {}), [sender]: why }
  });
  return true;
}

/** A private message's sender, worth the same look at their public notes */
export function messageWorthLookingAt(sender: string, text: string, follows: () => string[]): boolean {
  const settings = readBotSettings();
  if (!settings.enabled || !settings.spam) return false;
  if (lookedAt.has(sender) || sender in settings.hidden || settings.allowed.includes(sender)) return false;
  if (sender === CredentialManager.getPublicKey()) return false;
  if (!LINK.test(text) && !profileless.has(sender)) return false;
  if (follows().includes(sender)) return false;
  lookedAt.add(sender);
  return true;
}

/** A look that found nothing to go on: allowed again */
export const lookAgainLater = (pubkey: string): void => { lookedAt.delete(pubkey); };

/** Accounts being looked at right now — kept off screen until the answer is in */
const checking = new Set<string>();
export const startChecking = (pubkey: string): void => { checking.add(pubkey); };
export const doneChecking = (pubkey: string): void => { checking.delete(pubkey); };
export const isBeingChecked = (pubkey: string): boolean => checking.has(pubkey);

/**
 * Whether these, an account's latest notes, are a reply bot at work: the
 * same link under one stranger's note after another. Measured on one that
 * got through: thirty notes in twenty-four minutes, every one a reply with
 * a link, each to somebody else, from a handful of templates. A person who
 * shares a link in a few replies is nowhere near this.
 */
export function isReplyFlood(notes: NostrEventSigned[]): string | null {
  // The same words sent to one person after another: measured, forty copies
  // of one Chinese "resources updated, click to view", each naming someone
  // else, from an account with no profile
  const aimed = notes.filter(n => n.tags.some(t => t[0] === 'e' || t[0] === 'p'));
  const byText = new Map<string, Set<string>>();
  for (const note of aimed) {
    const text = (note.content || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (text.length < 8) continue;
    const people = byText.get(text) || new Set<string>();
    for (const t of note.tags) if (t[0] === 'p' && t[1]) people.add(t[1]);
    byText.set(text, people);
  }
  const widest = Math.max(0, ...[...byText.values()].map(p => p.size));
  if (widest >= 5) return `same message sent to ${widest} people`;

  const linkReplies = notes.filter(n =>
    n.tags.some(t => t[0] === 'e') && LINK.test(n.content || ''));
  if (linkReplies.length < 8) return null;
  const times = linkReplies.map(n => n.created_at || 0);
  const spanHours = (Math.max(...times) - Math.min(...times)) / 3600;
  if (spanHours > 6) return null;
  const people = new Set(linkReplies.flatMap(n => n.tags.filter(t => t[0] === 'p').map(t => t[1])));
  if (people.size < 5) return null;
  return `reply bot: ${linkReplies.length} link replies in ${spanHours < 1 ? 'under an hour' : `${Math.round(spanHours)}h`}`;
}

/** Hide this account for the reason given. True when it was not hidden already. */
export function hideAs(pubkey: string, why: string): boolean {
  const settings = readBotSettings();
  if (pubkey in settings.hidden || settings.allowed.includes(pubkey)) return false;
  writeBotSettings({
    ...settings,
    hidden: { ...settings.hidden, [pubkey]: '' },
    why: { ...(settings.why || {}), [pubkey]: why }
  });
  return true;
}

export function setBotMuting(changes: Partial<Pick<BotSettings, 'enabled' | 'byName' | 'spam' | 'publish'>>): void {
  writeBotSettings({ ...readBotSettings(), ...changes });
}

/** Let one bot through */
export function allowBot(pubkey: string): void {
  const settings = readBotSettings();
  if (settings.allowed.includes(pubkey)) return;
  writeBotSettings({ ...settings, allowed: [...settings.allowed, pubkey] });
}

/** Hide one again that was let through */
export function hideBotAgain(pubkey: string): void {
  const settings = readBotSettings();
  writeBotSettings({ ...settings, allowed: settings.allowed.filter(pk => pk !== pubkey) });
}

/** Whether this one is hidden here, as a bot rather than by the mute list */
export const isHiddenBot = (pubkey: string): boolean => hiddenBots().includes(pubkey);
