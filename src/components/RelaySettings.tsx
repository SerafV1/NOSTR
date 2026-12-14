import React, { useState, useEffect } from 'react';
import { RelayMark } from './RelayBadges';
import { getRelayPool } from '../nostr/relay';
import { NostrCore } from '../nostr/core';
import { readFeedTrail } from '../utils/feedTrail';
import { memoryTrailText } from '../utils/memoryTrail';
import { CredentialManager } from '../nostr/crypto';
import { RelayConfig } from '../types';
import { t } from '../i18n';

interface RelayWithCapabilities extends RelayConfig {
  connected: boolean;
  readable?: boolean;
  writable?: boolean;
  paid?: boolean;
  paymentRequired?: boolean;
  authRequired?: boolean;
  restrictedWrites?: boolean;
  paymentsUrl?: string;
  feeSummary?: string;
  writeBlockedReason?: string;
  /** What this relay actually did with your last post, if you've posted */
  writeAccepted?: boolean;
  writeReason?: string;
  name?: string;
  description?: string;
}

/**
 * Whether posts from this account can reach a relay. What the relay did
 * with a real post outranks what its NIP-11 document claims; only with no
 * evidence either way do we fall back to the document.
 */
const canWrite = (relay: RelayWithCapabilities): boolean => {
  if (relay.writeAccepted === true) return true;
  if (relay.writeAccepted === false) return false;
  return relay.writable !== false;
};

const writeExplanation = (relay: RelayWithCapabilities): string | undefined => {
  if (relay.writeAccepted === true) return 'Your last post was accepted here';
  if (relay.writeAccepted === false) {
    return relay.writeReason
      ? `This relay rejected your last post: ${relay.writeReason}`
      : t('This relay rejected your last post');
  }
  return relay.writeBlockedReason
    ? `This relay says it does not accept posts from accounts like yours: ${relay.writeBlockedReason}`
    : undefined;
};

const RelaySettings: React.FC = () => {
  const [relays, setRelays] = useState<RelayWithCapabilities[]>([]);
  const [newRelayUrl, setNewRelayUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  /** What the pool holds right now, without asking any relay anything */
  const showWhatIsKnown = () => {
    const relayPool = getRelayPool();
    const status = relayPool.getStatus();
    setRelays(relayPool.getRelayConfigs().map(config => ({
      ...config,
      connected: status.get(config.url) || false
    })));
  };

  const loadRelays = async (fetchCapabilities: boolean = false) => {
    const relayPool = getRelayPool();

    // Refresh connection status (attempts to reconnect disconnected relays).
    // Slow by nature — a relay that is down is given ten seconds to prove
    // otherwise — so the page is not left blank while it happens
    await relayPool.refreshConnectionStatus();

    const configs = relayPool.getRelayConfigs();
    const status = relayPool.getStatus();

    let relaysWithStatus = configs.map(config => ({
      ...config,
      connected: status.get(config.url) || false
    }));

    // Only fetch capabilities on first load or when requested
    if (fetchCapabilities || !initialized) {
      const capabilities = relayPool.getAllCapabilities();
      // NIP-11 describes the relay's policy for everyone; this describes
      // what it did for you. Where they disagree, the real publish wins:
      // a paid relay you've paid for accepts your posts, whatever its
      // information document keeps telling the world.
      const outcomes = relayPool.getWriteOutcomes(CredentialManager.getPublicKey() || '');
      console.log('[Settings] All capabilities:', capabilities);
      relaysWithStatus = relaysWithStatus.map(r => ({
        ...r,
        readable: capabilities.get(r.url)?.readable ?? true,
        writable: capabilities.get(r.url)?.writable ?? true,
        paid: capabilities.get(r.url)?.paid ?? false,
        paymentRequired: capabilities.get(r.url)?.paymentRequired ?? false,
        authRequired: capabilities.get(r.url)?.authRequired ?? false,
        restrictedWrites: capabilities.get(r.url)?.restrictedWrites ?? false,
        paymentsUrl: capabilities.get(r.url)?.paymentsUrl ?? '',
        feeSummary: capabilities.get(r.url)?.feeSummary ?? '',
        writeBlockedReason: capabilities.get(r.url)?.writeBlockedReason ?? '',
        writeAccepted: outcomes[r.url]?.accepted,
        writeReason: outcomes[r.url]?.reason ?? '',
        name: capabilities.get(r.url)?.name ?? '',
        description: capabilities.get(r.url)?.description ?? ''
      }));
      if (!initialized) setInitialized(true);
    }

    setRelays(relaysWithStatus);
  };

  useEffect(() => {
    // The list is on screen from the first frame; reconnecting and reading
    // each relay's document happens behind it
    showWhatIsKnown();
    loadRelays(true); // Fetch capabilities on initial load
    // Refresh relay status every 5 seconds (without re-fetching capabilities)
    const interval = setInterval(() => loadRelays(false), 5000);
    return () => clearInterval(interval);
  }, []);

  const [showTrail, setShowTrail] = useState(false);
  const [trailCopied, setTrailCopied] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  /** Asked only when no list of this account's own could be found anywhere */
  const [needsFirstList, setNeedsFirstList] = useState(false);
  const [published, setPublished] = useState<number | null>(null);
  const [memoryCopied, setMemoryCopied] = useState(false);
  const memory = showMemory ? memoryTrailText() : '';
  const trail = showTrail ? readFeedTrail() : [];

  const handleAddRelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!newRelayUrl.trim()) {
      setError(t('Relay URL cannot be empty'));
      return;
    }

    setLoading(true);
    try {
      const relayPool = getRelayPool();
      const success = await relayPool.addRelay(newRelayUrl.trim());

      if (success) {
        setNewRelayUrl('');
        loadRelays(true); // Now capabilities are guaranteed to be populated
        void announceRelays();
      } else {
        setError(t('Failed to add relay'));
      }
    } catch (err) {
      console.error('Error adding relay:', err);
      setError(t('Error adding relay'));
    } finally {
      setLoading(false);
    }
  };

  /**
   * Tell the network where this account reads and writes (NIP-65).
   *
   * Somebody else's client finds your posts by asking for this list, so a
   * change to the relays here is only half done until it is published.
   * Quiet if it fails: the relays are already changed, and a refused
   * signature should not read as the change not having happened.
   */
  const announceRelays = async (options: { createIfMissing?: boolean } = {}) => {
    try {
      await NostrCore.publishRelayList(options);
      setPublished(Date.now());
    } catch (err) {
      if (err instanceof Error && err.message === NostrCore.NO_EXISTING_RELAY_LIST) {
        // Nothing of this account's own was found out there. It may have none
        // — or may keep one on relays this browser does not read, in which
        // case publishing would replace it. Its owner decides.
        setError(null);
        setNeedsFirstList(true);
        return;
      }
      console.error('Failed to publish the relay list:', err);
      setError(t('Could not publish your relay list'));
    }
  };

  const handleRemoveRelay = async (url: string) => {
    setLoading(true);
    try {
      const relayPool = getRelayPool();
      await relayPool.removeRelay(url);
      loadRelays();
      void announceRelays();
    } catch (err) {
      console.error('Error removing relay:', err);
      setError(t('Error removing relay'));
    } finally {
      setLoading(false);
    }
  };

  const handleToggleRead = async (url: string) => {
    const relay = relays.find(r => r.url === url);
    if (relay) {
      const relayPool = getRelayPool();
      relayPool.updateRelayCapabilities(url, !relay.read, relay.write);
      loadRelays();
    }
  };

  const handleToggleWrite = async (url: string) => {
    const relay = relays.find(r => r.url === url);
    if (relay) {
      const relayPool = getRelayPool();
      relayPool.updateRelayCapabilities(url, relay.read, !relay.write);
      loadRelays();
    }
  };

  const handleReconnectAll = async () => {
    setLoading(true);
    try {
      const relayPool = getRelayPool();
      await relayPool.refreshConnectionStatus();
      await loadRelays(true); // Fetch capabilities when reconnecting
    } catch (err) {
      console.error('Error reconnecting relays:', err);
      setError(t('Error reconnecting relays'));
    } finally {
      setLoading(false);
    }
  };

  // Deduplicated by address: the pool can hold the same relay twice after a
  // reconnect, and a list that shows it twice invites removing it twice
  const shown = [...new Map(relays.map(r => [r.url, r])).values()];
  const ownRelays = shown.filter(r => !r.outbox);
  const fromFollows = shown.filter(r => r.outbox);

  return (
    <section className="settings-section">
      <h2>{t("Relay Management")}</h2>

      <div className="relay-stats">
        <div className="relay-stat">
          <span className="relay-stat-label">{t("Your Relays")}</span>
          <span className="relay-stat-value">{ownRelays.length}</span>
        </div>
        <div className="relay-stat">
          <span className="relay-stat-label">{t("Connected")}</span>
          <span className="relay-stat-value">{relays.filter(r => r.connected).length}</span>
        </div>
        {fromFollows.length > 0 && (
          <div className="relay-stat">
            <span className="relay-stat-label">{t("From your follows")}</span>
            <span className="relay-stat-value">{fromFollows.length}</span>
          </div>
        )}
      </div>

      <div className="relay-actions">
        <button
          className="btn btn-secondary"
          onClick={handleReconnectAll}
          disabled={loading}
        >
          {loading ? t('Reconnecting...') : t('Reconnect All Relays')}
        </button>
      </div>

      <form className="add-relay-form" onSubmit={handleAddRelay}>
        <div className="relay-input-group">
          <input
            type="text"
            className="relay-input"
            placeholder={t("wss://relay.example.com")}
            value={newRelayUrl}
            onChange={(e) => setNewRelayUrl(e.target.value)}
            disabled={loading}
          />
          <button
            type="submit"
            className="add-relay-btn"
            disabled={loading}
          >
            {loading ? t('Adding...') : t('Add Relay')}
          </button>
        </div>
      </form>

      {error && <div className="error-message">{error}</div>}

      {/* Telling the network where to find you (NIP-65). Never done on its
          own: a list kept on relays this browser does not read looks like no
          list at all, and publishing over it took somebody's own away. */}
      <div className="relay-announce">
        {needsFirstList ? (
          <>
            <p className="settings-hint">
              {t("No relay list of yours could be found. If you keep one in another client, publishing from here would replace it — open that client instead. If you have never had one, publishing lets others find where you post.")}
            </p>
            <button
              type="button"
              className="add-relay-btn"
              onClick={() => { setNeedsFirstList(false); void announceRelays({ createIfMissing: true }); }}
            >
              {t("Publish my relay list anyway")}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => setNeedsFirstList(false)}
            >
              {t("Leave it alone")}
            </button>
          </>
        ) : (
          <>
            <p className="settings-hint">
              {t("Other clients find where you post by reading the relay list you publish (NIP-65). Publishing from here keeps every relay already in it and adds the ones above.")}
            </p>
            <button type="button" className="add-relay-btn" onClick={() => announceRelays()}>
              {published ? '✓ Published' : t('Publish my relay list')}
            </button>
          </>
        )}
      </div>

      <div className="relays-list">
        <h3 style={{ marginTop: 0 }}>{t("Configured Relays")}</h3>
        {ownRelays.length === 0 ? (
          <div className="no-relays">
            <p>{t("No relays configured. Add one above to get started.")}</p>
          </div>
        ) : (
          [...ownRelays, ...fromFollows].map((relay, index) => {
            // The relays of your own end here; what follows was opened for
            // the people you follow, and is not part of your list
            const opensTheirs = fromFollows.length > 0 && index === ownRelays.length;
            return (
            <React.Fragment key={relay.url}>
            {opensTheirs && (
              <div className="relay-group-heading">
                <h3>{t("Read because you follow people there")}</h3>
                <p>
                  {t("Opened from the relay lists those accounts publish (NIP-65), so their posts arrive here. Read only, never published to, and not part of the relays above.")}
                </p>
              </div>
            )}
            <div className="relay-card">
              <div className="relay-header">
                <div className="relay-url">
                  {/* The same mark the notes carry, so a relay is recognised
                      in both places by the same picture */}
                  <RelayMark url={relay.url} />
                  {relay.url}
                  {relay.outbox && (
                    <span
                      className="relay-outbox-mark"
                      title={t("Opened because somebody you follow publishes here (NIP-65). Read only, and not saved with your own relays.")}
                    >
                      {t("from your follows")}
                    </span>
                  )}
                </div>
                <div className={`relay-status ${relay.connected ? 'connected' : 'disconnected'}`}>
                  <span className="relay-status-indicator"></span>
                  {relay.connected ? t('Connected') : t('Disconnected')}
                </div>
              </div>

              <div className="relay-info-row">
                <div className="relay-capability-status">
                  <span className={`capability-indicator ${relay.readable !== false ? 'enabled' : 'disabled'}`}>
                    {relay.readable !== false ? '✓' : '✗'} Readable
                  </span>
                  <span
                    className={`capability-indicator ${canWrite(relay) ? 'enabled' : 'disabled'}`}
                    title={writeExplanation(relay)}
                  >
                    {canWrite(relay) ? '✓' : '✗'} Writable
                  </span>
                  {relay.paymentRequired && (
                    relay.paymentsUrl ? (
                      <a
                        className="capability-indicator paid"
                        href={relay.paymentsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t("Opens this relay's payment page")}
                      >
                        💳 Payment required{relay.feeSummary ? ` — ${relay.feeSummary}` : ''} ↗
                      </a>
                    ) : (
                      <span className="capability-indicator paid">
                        💳 Payment required{relay.feeSummary ? ` — ${relay.feeSummary}` : ''}
                      </span>
                    )
                  )}
                  {relay.restrictedWrites && (
                    <span className="capability-indicator restricted" title={t("This relay only accepts posts from accounts it has approved")}>
                      ✍️ Restricted writes
                    </span>
                  )}
                  {relay.authRequired && (
                    <span className="capability-indicator restricted" title={t("NIP-42: this relay requires you to authenticate with your key before it accepts posts")}>
                      🔒 Auth required
                    </span>
                  )}
                  {relay.name && (
                    <span className="relay-name" title={relay.description}>
                      {relay.name}
                    </span>
                  )}
                </div>
              </div>

              <div className="relay-capabilities">
                <div className="capability">
                  <label>
                    <input
                      type="checkbox"
                      checked={relay.read}
                      onChange={() => handleToggleRead(relay.url)}
                    />
                    <span>{t("Enable Reading")}</span>
                  </label>
                </div>
                <div className="capability">
                  {/* The relay itself says it won't take posts from an
                      account like this one, so offering the switch would
                      only promise something the next publish can't keep */}
                  <label
                    className={canWrite(relay) ? undefined : 'capability-unavailable'}
                    title={writeExplanation(relay)}
                  >
                    <input
                      type="checkbox"
                      checked={relay.write && canWrite(relay)}
                      disabled={!canWrite(relay)}
                      onChange={() => handleToggleWrite(relay.url)}
                    />
                    <span>{t("Writable (Publish)")}</span>
                  </label>
                </div>
              </div>

              <button
                className="remove-relay-btn"
                onClick={() => handleRemoveRelay(relay.url)}
                disabled={loading}
              >
                {t("Remove Relay")}
              </button>
            </div>
            </React.Fragment>
            );
          })
        )}
      </div>

      {/* What the timeline did, and why — the trail the feed writes as it
          changes. Kept here rather than in a console because the reports that
          need it come from phones. */}
      <div className="feed-trail">
        <button
          type="button"
          className="feed-trail-toggle"
          onClick={() => setShowTrail(open => !open)}
        >
          {showTrail ? t('Hide feed activity') : t('Feed activity')}
        </button>

        {showTrail && (
          <>
            <p className="settings-hint">
              {t("The last few things the timeline did: what arrived, what waited behind the \"new posts\" button, and what happened when it was pressed.")}
            </p>
            <pre className="feed-trail-lines">{trail.join('\n') || 'Nothing recorded yet'}</pre>
            <button
              type="button"
              className="add-relay-btn"
              onClick={async () => {
                const text = trail.join('\n');
                try {
                  await navigator.clipboard.writeText(text);
                  setTrailCopied(true);
                  setTimeout(() => setTrailCopied(false), 2000);
                } catch {
                  prompt(t('Copy this:'), text);
                }
              }}
            >
              {trailCopied ? '✓ Copied' : t('Copy')}
            </button>
          </>
        )}
      </div>

      {/* What the page is holding, sampled every five minutes while it runs.
          Kept here for the same reason as the feed's record: the reports that
          need it come from somebody's own long session, not from a test. */}
      <div className="feed-trail">
        <button
          type="button"
          className="feed-trail-toggle"
          onClick={() => setShowMemory(open => !open)}
        >
          {showMemory ? t('Hide memory') : t('Memory')}
        </button>

        {showMemory && (
          <>
            <p className="settings-hint">
              {t("What this tab is holding, every five minutes since it was opened, and now. If the app grows over a long session, whichever column keeps climbing is the cause — copy it and send it over.")}
            </p>
            <pre className="feed-trail-lines">{memory}</pre>
            <button
              type="button"
              className="add-relay-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(memory);
                  setMemoryCopied(true);
                  setTimeout(() => setMemoryCopied(false), 2000);
                } catch {
                  prompt(t('Copy this:'), memory);
                }
              }}
            >
              {memoryCopied ? '✓ Copied' : t('Copy')}
            </button>
          </>
        )}
      </div>
    </section>
  );
};

export default RelaySettings;
