import React, { useEffect, useState } from 'react';
import { NostrCore, EventCache } from '../nostr/core';
import { readBotSettings, setBotMuting, allowBot, hideBotAgain } from '../nostr/botMute';
import { UserProfile } from '../types';
import { formatAddress } from '../utils/helpers';
import EmojiText from './EmojiText';
import Pic from './Pic';
import { t } from '../i18n';
import { tx } from '../i18n/tx';

/**
 * Bots hidden without being muted one by one, and the way to let any of
 * them back (see nostr/botMute).
 */
const BotSettings: React.FC<{ relaysConnected: boolean }> = ({ relaysConnected }) => {
  const [settings, setSettings] = useState(() => readBotSettings());
  const [profiles, setProfiles] = useState<Map<string, UserProfile>>(new Map());
  const [adding, setAdding] = useState(false);
  // Which of the hidden ones to put on the nostr mute list
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [onList, setOnList] = useState<Set<string>>(() => NostrCore.getMuteListPubkeys());
  const [note, setNote] = useState('');

  const reload = () => {
    setSettings({ ...readBotSettings() });
    setOnList(NostrCore.getMuteListPubkeys());
  };

  useEffect(() => {
    // Bots met on an earlier visit are in storage, not yet looked at
    if (readBotSettings().enabled) NostrCore.scanKnownProfilesForBots();
    reload();
    return NostrCore.onMutesChanged(reload);
  }, []);

  const everyone = [...Object.keys(settings.hidden)];
  useEffect(() => {
    if (!relaysConnected || everyone.length === 0) return;
    setProfiles(new Map(everyone.map(pk => [pk, EventCache.getProfile(pk)]).filter(([, p]) => p) as [string, UserProfile][]));
    NostrCore.fetchProfiles(everyone).then(found => setProfiles(prev => new Map([...prev, ...found])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relaysConnected, everyone.length]);

  const change = (changes: { enabled?: boolean; byName?: boolean; spam?: boolean; publish?: boolean }) => {
    setBotMuting(changes);
    if (changes.enabled !== false) NostrCore.scanKnownProfilesForBots();
    else NostrCore.refreshMutes();
    reload();
  };

  const allowed = new Set(settings.allowed);
  const hidden = everyone.filter(pk => !allowed.has(pk));
  const letThrough = everyone.filter(pk => allowed.has(pk));

  const pickable = hidden.filter(pk => !onList.has(pk));
  const toggle = (pubkey: string) => setPicked(current => {
    const next = new Set(current);
    if (next.has(pubkey)) next.delete(pubkey); else next.add(pubkey);
    return next;
  });

  const addToMuteList = async () => {
    const chosen = pickable.filter(pk => picked.has(pk));
    if (chosen.length === 0) return;
    setAdding(true);
    setNote('');
    try {
      const added = await NostrCore.restoreMutes(chosen);
      setPicked(new Set());
      reload();
      setNote(added > 0
        ? `${added} added to your nostr mute list — other clients will hide them too.`
        : t('They are all on your mute list already.'));
    } catch (error) {
      setNote(error instanceof Error ? error.message : t('The mute list could not be updated.'));
    } finally {
      setAdding(false);
    }
  };

  const row = (pubkey: string, action: React.ReactNode, pick?: boolean) => {
    const profile = profiles.get(pubkey);
    const name = profile?.display_name || profile?.name || settings.hidden[pubkey] || formatAddress(pubkey);
    return (
      <div key={pubkey} className="muted-row">
        {pick && (
          onList.has(pubkey)
            ? <span className="bot-on-list" title={t("Already on your nostr mute list")}>✓ {t("muted")}</span>
            : <input
                type="checkbox"
                className="bot-pick"
                checked={picked.has(pubkey)}
                onChange={() => toggle(pubkey)}
                title={t("Pick for your nostr mute list")}
              />
        )}
        <span className="muted-person">
          {profile?.picture
            ? <Pic src={profile.picture} className="muted-avatar" width={40} height={40} />
            : <span className="muted-avatar-placeholder">{name.charAt(0).toUpperCase()}</span>}
          <span className="muted-name">
            <EmojiText text={name} emojis={profile?.emojis} />
            {settings.why?.[pubkey] && <span className="bot-why">{t(settings.why[pubkey])}</span>}
          </span>
        </span>
        {action}
      </div>
    );
  };

  return (
    <div className="bot-settings">
      <h2>{t("Bots")}</h2>
      <p className="settings-description">
        {tx('Accounts that say they are bots ({code} in their profile, NIP-24) are hidden everywhere a mute reaches — replies, feeds, notifications, messages and stream chat — as soon as their profile is seen. Nothing is signed or published; accounts you follow are never hidden.', { code: <code>"bot": true</code> })}
      </p>

      <label className="bot-option">
        <input type="checkbox" checked={settings.enabled} onChange={e => change({ enabled: e.target.checked })} />
        {t("Hide bots automatically")}
      </label>
      <label className={`bot-option ${settings.enabled ? '' : 'disabled'}`}>
        <input
          type="checkbox"
          checked={settings.byName}
          disabled={!settings.enabled}
          onChange={e => change({ byName: e.target.checked })}
        />
        {t("Also hide accounts whose name ends in “bot”")}{' '}
        <span className="bot-option-hint">{t("for bots that do not say so in their profile — may catch a person now and then")}</span>
      </label>
      <label className={`bot-option ${settings.enabled ? '' : 'disabled'}`}>
        <input
          type="checkbox"
          checked={settings.spam}
          disabled={!settings.enabled}
          onChange={e => change({ spam: e.target.checked })}
        />
        {t("Also hide link spam in replies")}{' '}
        <span className="bot-option-hint">
          {t("a reply or mention with a link, from an account with no profile, written in disguised letters (“EТhereum”), or in the words wallet scams use (airdrop, eligibility, claim your allocation)")}
        </span>
      </label>

      <label className={`bot-option ${settings.enabled ? '' : 'disabled'}`}>
        <input
          type="checkbox"
          checked={settings.publish}
          disabled={!settings.enabled}
          onChange={e => change({ publish: e.target.checked })}
        />
        {t("Also add each new one to my nostr mute list")}{' '}
        <span className="bot-option-hint">
          {t('so other clients hide them too — signed in a batch every few seconds; with an extension, each batch asks to be approved')}
        </span>
      </label>

      {settings.enabled && (
        <>
          <h3>{t('Hidden ({count})', { count: hidden.length })}</h3>
          {hidden.length === 0 ? (
            <p className="settings-description">{t("No bots met yet. They are listed here as they turn up.")}</p>
          ) : (
            <>
              <div className="muted-list">
                {hidden.map(pk => row(pk, (
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => { allowBot(pk); NostrCore.refreshMutes(); reload(); }}>
                    {t("Let through")}
                  </button>
                ), true))}
              </div>
              {pickable.length > 0 && (
                <div className="bot-publish">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setPicked(picked.size === pickable.length ? new Set() : new Set(pickable))}
                  >
                    {picked.size === pickable.length ? t('Pick none') : t('Pick all')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={addToMuteList}
                    disabled={adding || picked.size === 0}
                  >
                    {adding ? t('Adding…') : picked.size ? t('Add {count} picked to my nostr mute list', { count: picked.size }) : t('Add picked to my nostr mute list')}
                  </button>
                </div>
              )}
              <p className="bot-option-hint">{t("Tick the ones other clients should hide too. One signature for all of them.")}</p>
              {note && <p className="settings-description">{note}</p>}
            </>
          )}

          {letThrough.length > 0 && (
            <>
              <h3>{t('Let through ({count})', { count: letThrough.length })}</h3>
              <div className="muted-list">
                {letThrough.map(pk => row(pk, (
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => { hideBotAgain(pk); NostrCore.refreshMutes(); reload(); }}>
                    {t("Hide again")}
                  </button>
                )))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default BotSettings;
