import React, { useEffect, useState } from 'react';
import { Toast, dismissToast, onToasts } from '../utils/toast';

/** Draws the notices from utils/toast, newest at the bottom */
const Toaster: React.FC = () => {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => onToasts(setList), []);
  if (list.length === 0) return null;
  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map(t => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-mark">
            {t.kind === 'pending' ? <span className="toast-spinner" /> : t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : 'i'}
          </span>
          <span className="toast-text">{t.text}</span>
          {t.kind !== 'pending' && (
            <button type="button" className="toast-close" onClick={() => dismissToast(t.id)} aria-label="Dismiss">×</button>
          )}
        </div>
      ))}
    </div>
  );
};

export default Toaster;
