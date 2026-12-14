import React, { useState, useEffect } from 'react';
import LanguagePicker from './LanguagePicker';
import RazrWordmark from './RazrWordmark';
import { NostrCrypto, CredentialManager, ExtensionManager } from '../nostr/crypto';
import { isAndroid } from '../utils/platform';
import {
  connectBunker,
  startNostrConnect,
  reconnectBunker,
  readPairing,
  forgetPairing,
  EVERYDAY_PERMISSIONS
} from '../nostr/bunker';
import { usePageMeta } from '../hooks/usePageMeta';
import { t } from '../i18n';

interface LoginPageProps {
  onLogin: (privkey: string) => void;
}

const LoginPage: React.FC<LoginPageProps> = ({ onLogin }) => {
  // The page anyone without an account lands on, whatever address they
  // asked for — so this is the one a search engine reads. No title of its
  // own: it takes the site's.
  usePageMeta({});
  const [amberError, setAmberError] = useState<string | null>(null);
  // A signer that can't hand the answer back through the URL copies it to
  // the clipboard instead — NIP-55 says as much, and Amber does exactly that
  // for web callers. So the paste box opens alongside the request rather
  // than being offered only after something visibly fails.

  const [bunkerUri, setBunkerUri] = useState('');
  const [bunkerBusy, setBunkerBusy] = useState(false);

  // Pairing over a relay instead of handing off to the app: nothing here
  // depends on the browser being willing to launch another application, so
  // signing keeps working where NIP-55 gets throttled
  const handleBunkerConnect = async () => {
    setAmberError(null);
    setBunkerBusy(true);
    try {
      const pubkey = await connectBunker(bunkerUri);
      CredentialManager.storePublicKey(pubkey);
      CredentialManager.setBunkerMode(true);
      onLogin('__signer__');
    } catch (error) {
      setAmberError(error instanceof Error ? error.message : t('Could not reach the signer'));
    } finally {
      setBunkerBusy(false);
    }
  };

  // A signer this browser has been paired with before — logging back in
  // through it needs no new invitation
  const [knownSigner, setKnownSigner] = useState(() => !!readPairing());

  const [connectUri, setConnectUri] = useState('');
  const [connectWaiting, setConnectWaiting] = useState(false);
  // What the pairing is doing, shown as it happens — otherwise a failure
  // gives nothing to act on but "still waiting"
  const [connectStatus, setConnectStatus] = useState<string | null>(null);
  const [connectCopied, setConnectCopied] = useState(false);

  // The direction Amber makes easy: this page publishes an invitation and
  // the signer joins it, so nothing has to be found in Amber's own menus
  // One tap: make the invitation and open Amber with it. Splitting those in
  // two only made sense while the link had to be carried by hand.
  const handleStartConnect = async () => {
    setAmberError(null);
    setConnectCopied(false);

    // Already paired? Ask that signer directly. Sending it a fresh
    // invitation would only produce a connection it has to replace — and
    // while it decides that, this page has nothing to wait for.
    if (readPairing()) {
      setConnectStatus(t('Asking the signer you are already paired with…'));
      try {
        const pubkey = await reconnectBunker();
        CredentialManager.storePublicKey(pubkey);
        CredentialManager.setBunkerMode(true);
        onLogin('__signer__');
        return;
      } catch {
        setConnectStatus(t('That signer did not answer — inviting it afresh.'));
        forgetPairing();
      }
    }
    setConnectStatus(t('Opening Amber…'));
    // The invitation names what it will ask to sign. That isn't the app
    // granting itself anything — it's what Amber shows you to approve or
    // refuse, and with nothing named there is nothing for it to offer.
    const { uri, connected } = startNostrConnect(setConnectStatus, EVERYDAY_PERMISSIONS);
    setConnectUri(uri);
    setConnectWaiting(true);
    window.location.href = uri;
    connected
      .then(pubkey => {
        CredentialManager.storePublicKey(pubkey);
        CredentialManager.setBunkerMode(true);
        onLogin('__signer__');
      })
      .catch(error => {
        setAmberError(error instanceof Error ? error.message : t('The signer never connected'));
      })
      .finally(() => setConnectWaiting(false));
  };

  const copyConnectUri = async () => {
    try {
      await navigator.clipboard.writeText(connectUri);
      setConnectCopied(true);
    } catch {
      setAmberError(t('Could not copy — select the link above and copy it by hand.'));
    }
  };

  const [privkey, setPrivkey] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [mode, setMode] = useState<'login' | 'generate' | 'extension'>('login');
  const [hasExtension, setHasExtension] = useState(false);
  const [isExtensionLoading, setIsExtensionLoading] = useState(false);

  // Check for extension on mount
  useEffect(() => {
    setHasExtension(ExtensionManager.hasExtension());
  }, []);

  const generateNewKey = () => {
    setIsGenerating(true);
    try {
      const newKey = NostrCrypto.generatePrivateKey();
      setPrivkey(newKey);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (privkey.trim()) {
      onLogin(privkey.trim());
    }
  };

  const handleExtensionLogin = async () => {
    if (!ExtensionManager.hasExtension()) {
      alert(
        t('No NOSTR extension detected. Make sure nos2x, Alby, or a similar NIP-07 ') +
        'extension is installed and enabled for this browser, then reload the page.'
      );
      return;
    }

    setIsExtensionLoading(true);
    try {
      const pubkey = await ExtensionManager.loginWithExtension();
      if (pubkey) {
        // Pass empty string as privkey, the app will use extension mode
        onLogin('__extension__');
      } else {
        alert(t('Failed to login with extension. Make sure it\'s installed and enabled.'));
      }
    } catch (error) {
      console.error('Extension login failed:', error);
      alert(error instanceof Error ? error.message : t('Extension login failed'));
    } finally {
      setIsExtensionLoading(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setPrivkey(text.trim());
    } catch (error) {
      alert(t('Failed to read clipboard'));
    }
  };

  return (
    <div className="login-page">
      <LanguagePicker className="login-language" />
      <div className="login-container">
        <div className="login-header">
          <h1 className="login-title"><RazrWordmark height={54} /></h1>
          <p>{t("A decentralized social network")}</p>
        </div>

        <div className="login-content">
          {mode === 'login' ? (
            <>
              <div className="extension-login-section">
                <div className="extension-card">
                  {isAndroid() && (
                    <div className="amber-login">
                      <h3>📱 Login with Amber</h3>
                      <p className="extension-desc">
                        {t("Your key stays in Amber, which asks you to approve each action.")}
                      </p>

                      {/* One button. It works out whether this browser is
                          already paired and either asks that signer directly
                          or sends it a fresh invitation — a choice the person
                          logging in has no way to make correctly, and no
                          reason to be asked about. */}
                      <button
                        type="button"
                        className="btn btn-extension"
                        onClick={handleStartConnect}
                        disabled={connectWaiting}
                      >
                        {connectWaiting ? t('Waiting for Amber…') : '🔗 Login with Amber'}
                      </button>

                      {connectStatus && <p className="connect-status">{connectStatus}</p>}
                      {amberError && <div className="login-error">{amberError}</div>}


                      <details className="amber-handoff">
                        <summary>{t("Amber didn't open, or nothing happened?")}</summary>

                        {connectUri && (
                          <div className="connect-uri">
                            <a className="btn btn-secondary btn-small" href={connectUri}>
                              {t("Open Amber again")}
                            </a>
                            <p className="extension-desc">
                              {t("Or copy this into Amber, as a new application:")}
                            </p>
                            <code className="connect-uri-text">{connectUri}</code>
                            <button type="button" className="btn btn-secondary btn-small" onClick={copyConnectUri}>
                              {connectCopied ? t('Copied ✓') : t('Copy link')}
                            </button>
                          </div>
                        )}

                        <div className="signer-pairing">
                          <p className="extension-desc">
                            Or go the other way: in Amber open <em>{t("nsec bunker")}</em> and paste
                            its <code>bunker://</code> link here.
                          </p>
                          <input
                            type="text"
                            className="private-key-input signer-pairing-input"
                            placeholder={t("bunker://…")}
                            value={bunkerUri}
                            onChange={(e) => setBunkerUri(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-small"
                            onClick={handleBunkerConnect}
                            disabled={bunkerBusy || !bunkerUri.trim()}
                          >
                            {bunkerBusy ? t('Waiting for Amber…') : t('Pair with this link')}
                          </button>
                        </div>

                        {knownSigner && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => { forgetPairing(); setKnownSigner(false); }}
                          >
                            {t("Forget the signer this browser is paired with")}
                          </button>
                        )}
                      </details>

                      <div className="form-divider">{t("or")}</div>
                    </div>
                  )}

                  <div className="extension-header">
                    <h3>🔐 Login with Extension</h3>
                    <p className="extension-desc">{t("Use your NOSTR browser extension")}</p>
                  </div>
                  <p className="extension-info">
                    {t("Supporting extensions: Alby, nos2x, and other NIP-07 compatible wallets")}
                  </p>
                  <button 
                    type="button"
                    className="btn btn-extension"
                    onClick={handleExtensionLogin}
                    disabled={isExtensionLoading}
                  >
                    {isExtensionLoading ? '⟳ Connecting...' : '🔗 Login with Extension'}
                  </button>
                  {hasExtension && (
                    <div className="extension-badge">
                      ✓ NOSTR extension detected
                    </div>
                  )}
                </div>
              </div>
              <div className="form-divider">{t("or")}</div>
              <form onSubmit={handleLogin} className="login-form">
                <h2>{t("Manual Login")}</h2>
                <div className="form-group">
                  <label htmlFor="privkey">{t("Private Key (hex or nsec format)")}</label>
                  <textarea
                    id="privkey"
                    value={privkey}
                    onChange={(e) => setPrivkey(e.target.value)}
                    placeholder={t("Enter your private key...")}
                    className="private-key-input"
                    rows={4}
                  />
                </div>
                <button type="submit" className="btn btn-primary">
                  {t("Log In")}
                </button>
                <div className="form-divider">{t("or")}</div>
                <button 
                  type="button" 
                  className="btn btn-secondary"
                  onClick={handlePaste}
                >
                  {t("Paste from Clipboard")}
                </button>
                <button 
                  type="button" 
                  className="btn btn-outline"
                  onClick={() => setMode('generate')}
                >
                  {t("Generate New Key")}
                </button>
              </form>
            </>
          ) : (
            <div className="generate-form">
              <h2>{t("Generate New Key")}</h2>
              <p className="warning-text">⚠️ Save this key somewhere safe!</p>
              <button 
                className="btn btn-primary"
                onClick={generateNewKey}
                disabled={isGenerating}
              >
                {isGenerating ? t('Generating...') : t('Generate Key')}
              </button>
              {privkey && (
                <div className="key-display">
                  <p className="key-label">{t("Your private key:")}</p>
                  <div className="key-box">
                    <code>{privkey}</code>
                  </div>
                  <button 
                    type="button"
                    className="btn btn-small"
                    onClick={() => {
                      navigator.clipboard.writeText(privkey);
                      alert(t('Copied to clipboard'));
                    }}
                  >
                    {t("Copy to Clipboard")}
                  </button>
                  <button 
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onLogin(privkey)}
                  >
                    {t("Continue")}
                  </button>
                </div>
              )}
              <button 
                type="button"
                className="btn btn-outline"
                onClick={() => setMode('login')}
              >
                {t("Back to Login")}
              </button>
            </div>
          )}
        </div>

        <div className="login-info">
          <h3>{t("What is NOSTR?")}</h3>
          <p>
            {t("NOSTR is an open protocol that enables a decentralized social network. Unlike traditional social media, NOSTR gives you complete control over your identity and data through cryptographic keys.")}
          </p>
          <h3>{t("Getting Started")}</h3>
          <ul>
            <li>{t("Login with a browser extension (recommended)")}</li>
            <li>{t("Generate or import your private key")}</li>
            <li>{t("Create your profile")}</li>
            <li>{t("Follow users and publish notes")}</li>
            <li>{t("Interact with the decentralized network")}</li>
          </ul>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
