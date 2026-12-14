import React, { useEffect, useState } from 'react';
import { Toast, dismissToast, onToasts } from '../utils/toast';
import { t } from '../i18n';

/** Draws the notices from utils/toast, newest at the bottom */
const Toaster: React.FC = () => {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => onToasts(setList), []);
  if (list.length === 0) return null;
  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map(item => (
        <div key={item.id} className={`toast toast-${item.kind}`}>
          <span className="toast-mark">
            {item.kind === 'pending' ? <span className="toast-spinner" /> : item.kind === 'success' ? '✓' : item.kind === 'error' ? '!' : 'i'}
          </span>
          <span className="toast-text">{item.text}</span>
          {item.kind !== 'pending' && (
            <button type="button" className="toast-close" onClick={() => dismissToast(item.id)} aria-label={t("Dismiss")}>×</button>
          )}
        </div>
      ))}
    </div>
  );
};

export default Toaster;
