import React from 'react';
import { LANGUAGES, Lang, getLanguage, setLanguage, t } from '../i18n';

/** Which language the app speaks */
const LanguagePicker: React.FC<{ className?: string }> = ({ className }) => (
  <label className={`language-picker ${className || ''}`}>
    <span className="language-picker-icon" aria-hidden="true">🌐</span>
    <select
      value={getLanguage()}
      onChange={e => setLanguage(e.target.value as Lang)}
      aria-label={t('Language')}
      title={t('Language')}
    >
      {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
    </select>
  </label>
);

export default LanguagePicker;
