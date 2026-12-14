import React from 'react';
import { NostrEventSigned } from '../types';
import ComposeNote from './ComposeNote';
import Pic from './Pic';
import { t } from '../i18n';

interface ComposeContext {
  authorName: string;
  authorPicture?: string;
  content: string;
}

interface ComposeModalProps {
  title: string;
  replyTo?: string;
  quoteNoteId?: string;
  /** Text the box opens with, where the app starts the post itself */
  initialContent?: string;
  /** Compact preview of the post being replied to/quoted, shown above the composer */
  context?: ComposeContext;
  onClose: () => void;
  onPublished: (event: NostrEventSigned) => void;
}

const ComposeModal: React.FC<ComposeModalProps> = ({
  title,
  replyTo,
  quoteNoteId,
  initialContent,
  context,
  onClose,
  onPublished
}) => {
  return (
    <div className="compose-modal-overlay" onClick={onClose}>
      <div className="compose-modal" onClick={(e) => e.stopPropagation()}>
        <div className="compose-modal-header">
          <button className="compose-modal-close" onClick={onClose} title={t("Close")}>
            ✕
          </button>
          <span className="compose-modal-title">{title}</span>
        </div>

        {context && (
          <div className="compose-modal-context">
            {context.authorPicture ? (
              <Pic src={context.authorPicture} className="compose-modal-context-avatar" width={40} height={40} />
            ) : (
              <div className="compose-modal-context-avatar-placeholder">
                {(context.authorName || '?').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="compose-modal-context-body">
              <span className="compose-modal-context-name">{context.authorName}</span>
              <p className="compose-modal-context-text">{context.content}</p>
            </div>
          </div>
        )}

        <ComposeNote
          replyTo={replyTo}
          quoteNoteId={quoteNoteId}
          initialContent={initialContent}
          onPublished={(event) => {
            onPublished(event);
            onClose();
          }}
        />
      </div>
    </div>
  );
};

export default ComposeModal;
