import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import RelaySettings from './RelaySettings';
import MediaServerSettings from './MediaServerSettings';
import MutedSettings from './MutedSettings';
import BotSettings from './BotSettings';
import BackupSettings from './BackupSettings';
import WalletSettings from './WalletSettings';
import { usePageMeta } from '../hooks/usePageMeta';
import LanguagePicker from './LanguagePicker';
import { t } from '../i18n';

interface SettingsPageProps {
  relaysConnected: boolean;
}

const SettingsPage: React.FC<SettingsPageProps> = ({ relaysConnected }) => {
  usePageMeta({ title: t('Settings'), noindex: true });
  const location = useLocation();
  const section = location.pathname.endsWith('/media')
    ? 'media'
    : location.pathname.endsWith('/muted')
      ? 'muted'
      : location.pathname.endsWith('/bots')
        ? 'bots'
      : location.pathname.endsWith('/wallet')
        ? 'wallet'
        : location.pathname.endsWith('/backup') ? 'backup' : 'relays';

  return (
    <div className="settings-page">
      <div className="settings-container">
        <div className="settings-title-row">
          <h1>{t("Settings")}</h1>
          <LanguagePicker />
        </div>

        <div className="settings-tabs">
          <Link
            to="/settings/relays"
            className={`settings-tab ${section === 'relays' ? 'active' : ''}`}
          >
            {t("Relays")}
          </Link>
          <Link
            to="/settings/media"
            className={`settings-tab ${section === 'media' ? 'active' : ''}`}
          >
            {t("Media Servers")}
          </Link>
          <Link
            to="/settings/muted"
            className={`settings-tab ${section === 'muted' ? 'active' : ''}`}
          >
            {t("Muted")}
          </Link>
          <Link
            to="/settings/bots"
            className={`settings-tab ${section === 'bots' ? 'active' : ''}`}
          >
            {t("Bots")}
          </Link>
          <Link
            to="/settings/wallet"
            className={`settings-tab ${section === 'wallet' ? 'active' : ''}`}
          >
            {t("Wallet")}
          </Link>
          <Link
            to="/settings/backup"
            className={`settings-tab ${section === 'backup' ? 'active' : ''}`}
          >
            {t("Backup")}
          </Link>
        </div>

        {section === 'relays' && <RelaySettings />}
        {section === 'media' && <MediaServerSettings />}
        {section === 'muted' && <MutedSettings relaysConnected={relaysConnected} />}
        {section === 'bots' && <BotSettings relaysConnected={relaysConnected} />}
        {section === 'wallet' && <WalletSettings />}
        {section === 'backup' && <BackupSettings />}
      </div>
    </div>
  );
};

export default SettingsPage;
