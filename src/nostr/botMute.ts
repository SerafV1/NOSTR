import { CredentialManager } from './crypto';
import { UserProfile } from '../types';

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
  /** pubkey → name when hidden, for the settings page */
  hidden: Record<string, string>;
  /** Let through by hand */
  allowed: string[];
}

const DEFAULTS: BotSettings = { enabled: true, byName: false, hidden: {}, allowed: [] };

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
  if (!looksLikeBot(profile, settings.byName)) return false;
  if (follows().includes(profile.pubkey)) return false;
  writeBotSettings({
    ...settings,
    hidden: { ...settings.hidden, [profile.pubkey]: profile.display_name || profile.name || '' }
  });
  return true;
}

export function setBotMuting(changes: Partial<Pick<BotSettings, 'enabled' | 'byName'>>): void {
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
