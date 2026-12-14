import React, { useState, useRef, useEffect } from 'react';
import { nip19 } from 'nostr-tools';
import { NostrEventSigned, UserProfile } from '../types';
import { NostrCore, EventCache, PersistentCache } from '../nostr/core';
import { CredentialManager } from '../nostr/crypto';
import { BlossomClient } from '../nostr/blossom';
import MediaLibraryPicker from './MediaLibraryPicker';
import { loadBlossomServers } from '../utils/blossomServers';
import {
  extractImageUrls,
  extractVideoUrls,
  extractEmbeds,
  extractPreviewLinkUrl,
  stripMediaUrls,
  splitContentTokens, extractStreamUrls } from '../utils/media';
import { extractMentionPubkeys, formatAddress } from '../utils/helpers';
import MediaEmbed from './MediaEmbed';
import LinkPreviewCard from './LinkPreviewCard';
import InlineStreamPlayer from './InlineStreamPlayer';
import InlineLiveStream from './InlineLiveStream';
import { RelayMark } from './RelayBadges';
import { getRelayPool } from '../nostr/relay';
import { extractStreamRefs } from '../utils/liveStream';
import VideoPlayer from './VideoPlayer';
import EmojiPicker from './EmojiPicker';
import GifPicker from './GifPicker';
import { useAnchoredPopup } from '../hooks/useAnchoredPopup';
import { detectMentionTrigger } from '../utils/mentions';
import { PollIcon, PersonIcon, ZapIcon, ImageIcon } from './Icons';
import Pic from './Pic';
import { t } from '../i18n';

const MAX_POLL_OPTIONS = 4;

interface ComposeNoteProps {
  onPublished?: (event: NostrEventSigned) => void;
  replyTo?: string;
  /** Note id to quote — a nostr:note1... reference is appended to the content */
  quoteNoteId?: string;
  /**
   * Text the box opens with — used where the app itself starts a post, like
   * sharing a stream. It takes precedence over a saved draft: the writer
   * asked for this post, not the one they abandoned earlier.
   */
  initialContent?: string;
}

const ComposeNote: React.FC<ComposeNoteProps> = ({ onPublished, replyTo, quoteNoteId, initialContent }) => {
  const [content, setContent] = useState(initialContent || '');
  // Debounced so the link card doesn't refetch on every keystroke
  const [previewLinkUrl, setPreviewLinkUrl] = useState<string | null>(null);
  // Set when this composer opened onto text left over from last time
  const [draftRestored, setDraftRestored] = useState(false);
  // Names for the accounts a reference in the text points at, so the preview
  // shows who is being mentioned rather than sixty characters of bech32
  const [referencedNames, setReferencedNames] = useState<Map<string, string>>(new Map());
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [publishing, setPublishing] = useState(false);
  // Which relays are being written to, and how each answered. Publishing is
  // the one moment a note's relays are not a matter of record but of what is
  // happening right now, so it is worth watching rather than waiting through.
  const [writing, setWriting] = useState<{ url: string; state: 'waiting' | 'took' | 'refused' }[]>([]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const emojiPicker = useAnchoredPopup(showEmojiPicker, () => setShowEmojiPicker(false));
  const [showGifPicker, setShowGifPicker] = useState(false);
  const gifPicker = useAnchoredPopup(showGifPicker, () => setShowGifPicker(false));
  const [showLibrary, setShowLibrary] = useState(false);
  const library = useAnchoredPopup(showLibrary, () => setShowLibrary(false));
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [showPoll, setShowPoll] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollType, setPollType] = useState<'user' | 'zap'>('user');
  const [pollDays, setPollDays] = useState(1);
  const [pollHours, setPollHours] = useState(0);
  const [pollMinutes, setPollMinutes] = useState(0);

  const [uploads, setUploads] = useState<{ name: string; progress: number }[]>([]);
  const [mediaServers] = useState(() => loadBlossomServers().filter(s => s.enabled));
  const [targetServer, setTargetServer] = useState(''); // '' = try every enabled server in order
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Mirrors `content` so concurrent uploads each append to the latest text
  // instead of racing against each other's stale closure
  const contentRef = useRef('');
  contentRef.current = content;

  // @mention autocomplete: mentionStart is the index of the triggering '@'
  // in `content`, or null when we're not in mention-typing mode
  const [mentionStart, setMentionStart] = useState<number | null>(null);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionSuggestions, setMentionSuggestions] = useState<UserProfile[]>([]);
  const mentionRequestId = useRef(0);
  const mentionWrapperRef = useRef<HTMLDivElement>(null);
  // Tracks handle -> pubkey for mentions inserted this session, so the
  // textarea can show a readable "@handle" while typing but the published
  // note still carries a proper nostr:npub reference (and 'p' tag) for it
  const mentionMapRef = useRef<Map<string, string>>(new Map());

  // Close the mention dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (mentionWrapperRef.current && !mentionWrapperRef.current.contains(e.target as Node)) {
        setMentionStart(null);
        setMentionQuery('');
        setMentionSuggestions([]);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Extract hashtags from content automatically
  const extractHashtagsFromContent = (text: string): string[] => {
    const hashtagRegex = /#[\w]+/g;
    const matches = text.match(hashtagRegex) || [];
    const tags = matches.map(tag => tag.slice(1).toLowerCase());
    return [...new Set(tags)]; // Remove duplicates
  };

  const updateContent = (newContent: string) => {
    setContent(newContent);
    setHashtags(extractHashtagsFromContent(newContent));
  };

  // Look backward from the cursor for an active "@query" being typed —
  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newContent = e.target.value;
    updateContent(newContent);

    const cursor = e.target.selectionStart ?? newContent.length;
    const trigger = detectMentionTrigger(newContent, cursor);
    if (trigger) {
      setMentionStart(trigger.start);
      setMentionQuery(trigger.query);
    } else {
      setMentionStart(null);
      setMentionQuery('');
      setMentionSuggestions([]);
    }
  };

  // Debounced people search while an "@query" is active: instant results
  // from the local profile cache, refined by a relay query once typing pauses
  useEffect(() => {
    if (mentionStart === null) return;

    const fromCache = EventCache.getAllProfiles()
      .filter(p => [p.name, p.display_name, p.nip05]
        .filter(Boolean).join(' ').toLowerCase().includes(mentionQuery.toLowerCase()))
      .slice(0, 5);
    setMentionSuggestions(fromCache);

    if (!mentionQuery.trim()) return;

    const requestId = ++mentionRequestId.current;
    const timer = setTimeout(async () => {
      try {
        const results = await NostrCore.searchProfiles(mentionQuery.trim(), 5);
        if (mentionRequestId.current === requestId) {
          setMentionSuggestions(results);
        }
      } catch (error) {
        console.error('Failed to load mention suggestions:', error);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [mentionQuery, mentionStart]);

  const selectMention = (profile: UserProfile) => {
    if (mentionStart === null) return;
    const textarea = textareaRef.current;
    const cursor = textarea?.selectionStart ?? mentionStart + 1 + mentionQuery.length;
    // Show a readable handle while typing — the raw npub is substituted
    // back in at publish time via mentionMapRef
    const handle = profile.name || profile.display_name || profile.nip05 || formatAddress(profile.pubkey);
    const mentionText = `@${handle} `;
    const newContent = content.slice(0, mentionStart) + mentionText + content.slice(cursor);
    updateContent(newContent);
    mentionMapRef.current.set(handle, profile.pubkey);

    setMentionStart(null);
    setMentionQuery('');
    setMentionSuggestions([]);

    requestAnimationFrame(() => {
      textarea?.focus();
      const newCursor = mentionStart + mentionText.length;
      textarea?.setSelectionRange(newCursor, newCursor);
    });
  };

  const updatePollOption = (index: number, value: string) => {
    setPollOptions(prev => prev.map((o, i) => (i === index ? value : o)));
  };

  const addPollOption = () => {
    setPollOptions(prev => (prev.length < MAX_POLL_OPTIONS ? [...prev, ''] : prev));
  };

  const removePollOption = (index: number) => {
    setPollOptions(prev => prev.filter((_, i) => i !== index));
  };

  const removePoll = () => {
    setShowPoll(false);
    setPollOptions(['', '']);
    setPollType('user');
    setPollDays(1);
    setPollHours(0);
    setPollMinutes(0);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ''; // allow re-selecting the same file later

    for (const file of files) {
      setUploads(prev => [...prev, { name: file.name, progress: 0 }]);
      try {
        const blob = await BlossomClient.uploadFile(file, targetServer || undefined, (progress) => {
          setUploads(prev => prev.map(u => (u.name === file.name ? { ...u, progress } : u)));
        });
        const separator = contentRef.current && !contentRef.current.endsWith('\n') ? '\n' : '';
        updateContent(`${contentRef.current}${separator}${blob.url} `);
      } catch (error) {
        console.error('Failed to upload file:', error);
        alert(error instanceof Error ? error.message : t('Failed to upload file'));
      } finally {
        setUploads(prev => prev.filter(u => u.name !== file.name));
      }
    }
  };

  const insertEmoji = (emoji: string) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      updateContent(content + emoji);
      return;
    }

    const start = textarea.selectionStart ?? content.length;
    const end = textarea.selectionEnd ?? content.length;
    updateContent(content.slice(0, start) + emoji + content.slice(end));

    // Restore focus/cursor after the re-render that follows setContent
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = start + emoji.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  /**
   * A gif goes in as its address, on a line of its own — the same thing the
   * client draws as a picture when the note is read back.
   */
  const insertGif = (url: string) => {
    setShowGifPicker(false);
    const separator = content && !content.endsWith('\n') ? '\n' : '';
    updateContent(`${content}${separator}${url}\n`);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Swap "@handle" back into a nostr:npub reference for every mention
  // selected from the dropdown this session, so the published note is a
  // real reference even though the textarea only ever showed the handle
  const resolveMentionHandles = (text: string): string => {
    let result = text;
    for (const [handle, pubkey] of mentionMapRef.current) {
      const pattern = new RegExp(`@${escapeRegExp(handle)}(?=[\\s.,!?;:]|$)`, 'g');
      result = result.replace(pattern, `nostr:${nip19.npubEncode(pubkey)}`);
    }
    return result;
  };

  // Live preview of the composed text with mentions and hashtags styled
  // the same way they'll render once published, for both post and reply
  /**
   * Drafts are per account and per context: a reply half-written under one
   * post must not turn up in the box under another, or in a new post.
   */
  const draftKey = (): string => {
    const pubkey = CredentialManager.getPublicKey() || 'anon';
    const context = replyTo ? `reply_${replyTo}` : quoteNoteId ? `quote_${quoteNoteId}` : 'new';
    return `draft_${pubkey}_${context}`;
  };

  const clearDraft = () => {
    PersistentCache.remove(draftKey());
    setDraftRestored(false);
  };

  const discardDraft = () => {
    clearDraft();
    updateContent('');
    mentionMapRef.current.clear();
    removePoll();
  };

  // Each abandoned reply leaves its own key behind, so without this they
  // accumulate forever in a storage the feed and profile caches also share
  useEffect(() => {
    const cutoff = Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('nostr_cache_draft_')) continue;
      try {
        const saved = JSON.parse(localStorage.getItem(key) || 'null');
        if (!saved?.content?.trim() || (saved.savedAt || 0) < cutoff) {
          localStorage.removeItem(key);
        }
      } catch {
        localStorage.removeItem(key); // unparseable — nothing to keep
      }
    }
  }, []);

  // Restore whatever was left behind last time this box was open — unless the
  // box was opened onto something specific, which would be overwritten
  useEffect(() => {
    if (initialContent) return;
    const saved = PersistentCache.get<{
      content?: string;
      mentions?: [string, string][];
      poll?: { options: string[]; type: 'user' | 'zap'; days: number; hours: number; minutes: number };
    }>(draftKey());
    if (!saved?.content?.trim()) return;

    updateContent(saved.content);
    // Without the handle -> pubkey map, a restored "@name" would publish as
    // plain text instead of a real mention
    mentionMapRef.current = new Map(saved.mentions || []);
    if (saved.poll) {
      setShowPoll(true);
      setPollOptions(saved.poll.options);
      setPollType(saved.poll.type);
      setPollDays(saved.poll.days);
      setPollHours(saved.poll.hours);
      setPollMinutes(saved.poll.minutes);
    }
    setDraftRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyTo, quoteNoteId]);

  // Save on a pause in typing rather than on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!content.trim()) {
        PersistentCache.remove(draftKey());
        return;
      }
      PersistentCache.set(draftKey(), {
        content,
        mentions: Array.from(mentionMapRef.current.entries()),
        poll: showPoll
          ? { options: pollOptions, type: pollType, days: pollDays, hours: pollHours, minutes: pollMinutes }
          : undefined,
        savedAt: Math.floor(Date.now() / 1000)
      });
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, showPoll, pollOptions, pollType, pollDays, pollHours, pollMinutes]);

  // The link card fetches through the serverless proxy, so it waits for a
  // pause in typing instead of firing a request per keystroke. Mirrors
  // EventCard: only for a link that isn't already rendering as media.
  useEffect(() => {
    const url = extractPreviewLinkUrl(content);
    const hasMedia = extractImageUrls(content).length > 0
      || extractVideoUrls(content).length > 0
      || extractEmbeds(content).length > 0;
    if (!url || hasMedia) {
      setPreviewLinkUrl(null);
      return;
    }
    const timer = setTimeout(() => setPreviewLinkUrl(url), 800);
    return () => clearTimeout(timer);
  }, [content]);

  /**
   * The post's text as it will render once published: links, hashtags and
   * mentions styled the same way EventCard styles them, and media URLs
   * stripped out because they show up as their own previews below.
   */
  const renderLivePreview = (): React.ReactNode[] => {
    const handles = Array.from(mentionMapRef.current.keys()).sort((a, b) => b.length - a.length);
    const mentionPattern = handles.length
      ? new RegExp(`(${handles.map(h => `@${escapeRegExp(h)}`).join('|')})`, 'g')
      : null;

    const parts: React.ReactNode[] = [];
    let key = 0;

    /** A "nostr:npub…" written into the text, shown as the person it names */
    const referencePattern = /(?:nostr:)?(?:npub1|nprofile1)[a-z0-9]{20,}/gi;
    const asReference = (piece: string): React.ReactNode | null => {
      try {
        const decoded = nip19.decode(piece.replace(/^nostr:/, ''));
        const pubkey = decoded.type === 'npub'
          ? decoded.data as string
          : decoded.type === 'nprofile'
            ? (decoded.data as { pubkey: string }).pubkey
            : null;
        if (!pubkey) return null;
        // Until the name is in, the short form beats the full bech32
        return (
          <span key={key++} className="mention-link">
            @{referencedNames.get(pubkey) || formatAddress(pubkey)}
          </span>
        );
      } catch {
        return null;
      }
    };

    for (const token of splitContentTokens(stripMediaUrls(content))) {
      if (token.type === 'link') {
        parts.push(<a key={key++} className="content-link">{token.value}</a>);
        continue;
      }
      if (token.type === 'hashtag') {
        parts.push(<span key={key++} className="hashtag-link">#{token.value}</span>);
        continue;
      }
      // Plain text can hold both an @handle picked from the suggestion list
      // and a reference written straight into the text
      const pieces = mentionPattern ? token.value.split(mentionPattern) : [token.value];
      for (const piece of pieces) {
        if (!piece) continue;
        if (mentionPattern && piece.startsWith('@') && handles.some(h => piece === `@${h}`)) {
          parts.push(<span key={key++} className="mention-link">{piece}</span>);
          continue;
        }
        for (const part of piece.split(new RegExp(`(${referencePattern.source})`, 'gi'))) {
          if (!part) continue;
          const reference = /^(?:nostr:)?(?:npub1|nprofile1)/i.test(part) ? asReference(part) : null;
          parts.push(reference ?? part);
        }
      }
    }
    return parts;
  };

  // A reference can arrive without ever being typed — the composer opened on
  // it, as sharing a stream does — so names are looked up from the text
  // rather than from what the writer picked out of the suggestion list
  useEffect(() => {
    const pubkeys = extractMentionPubkeys(content);
    const unknown = pubkeys.filter(pubkey => !referencedNames.has(pubkey));
    if (unknown.length === 0) return;

    let cancelled = false;
    const named = (profile?: UserProfile, pubkey?: string) =>
      profile?.display_name || profile?.name || formatAddress(pubkey || '');

    // Whatever is already known renders at once; the rest is asked for
    const fromCache = new Map<string, string>();
    const missing: string[] = [];
    for (const pubkey of unknown) {
      const cached = EventCache.getProfile(pubkey);
      if (cached) fromCache.set(pubkey, named(cached, pubkey));
      else missing.push(pubkey);
    }
    if (fromCache.size > 0) {
      setReferencedNames(prev => new Map([...prev, ...fromCache]));
    }
    if (missing.length === 0) return;

    NostrCore.fetchProfiles(missing).then(profiles => {
      if (cancelled) return;
      setReferencedNames(prev => {
        const next = new Map(prev);
        for (const pubkey of missing) next.set(pubkey, named(profiles.get(pubkey), pubkey));
        return next;
      });
    });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && mentionStart !== null) {
      setMentionStart(null);
      setMentionQuery('');
      setMentionSuggestions([]);
      return;
    }
    if (e.key === 'Enter' && e.ctrlKey) {
      handlePublish(e as any);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    const trimmedOptions = pollOptions.map(o => o.trim()).filter(Boolean);
    if (showPoll && trimmedOptions.length < 2) return;

    setPublishing(true);
    setWriting(getRelayPool().getWriteRelayUrls().map(url => ({ url, state: 'waiting' as const })));
    try {
      let event: NostrEventSigned | null;

      if (showPoll) {
        const totalSeconds = pollDays * 86400 + pollHours * 3600 + pollMinutes * 60;
        const endsAt = totalSeconds > 0 ? Math.floor(Date.now() / 1000) + totalSeconds : undefined;
        event = await NostrCore.publishPoll(content.trim(), trimmedOptions, pollType, endsAt);
      } else {
        let finalContent = resolveMentionHandles(content.trim());
        if (quoteNoteId) {
          try {
            finalContent += `\n\nnostr:${nip19.noteEncode(quoteNoteId)}`;
          } catch {
            finalContent += `\n\nnostr:${quoteNoteId}`;
          }
        }

        event = await NostrCore.publishNote(
          finalContent,
          replyTo,
          hashtags,
          extractMentionPubkeys(finalContent),
          (url, accepted) => setWriting(prev =>
            prev.map(relay => relay.url === url
              ? { ...relay, state: accepted ? 'took' : 'refused' }
              : relay)
          )
        );
      }

      if (event) {
        // Published — the draft has served its purpose. Cleared before the
        // state reset so the save effect can't write the old text back.
        clearDraft();
        setContent('');
        setHashtags([]);
        setShowEmojiPicker(false);
        mentionMapRef.current.clear();
        removePoll();
        onPublished?.(event);
      } else {
        alert(`Failed to publish ${showPoll ? 'poll' : 'note'} — check that you are logged in`);
      }
    } catch (error) {
      console.error(`Error publishing ${showPoll ? 'poll' : 'note'}:`, error);
      alert(error instanceof Error ? error.message : `Error publishing ${showPoll ? 'poll' : 'note'}`);
    } finally {
      setPublishing(false);
      // Left on screen a moment: the last relays answer as the box is
      // closing, and a row that vanished on the same tick showed nothing
      setTimeout(() => setWriting([]), 2500);
    }
  };

  return (
    <form className="compose-note" onSubmit={handlePublish}>
      {draftRestored && (
        <div className="compose-draft-notice">
          <span>Unfinished {replyTo ? 'reply' : 'post'} restored</span>
          <button type="button" className="compose-draft-discard" onClick={discardDraft}>
            {t("Discard")}
          </button>
        </div>
      )}
      <div className="compose-textarea-wrapper" ref={mentionWrapperRef}>
        <textarea
          ref={textareaRef}
          className="compose-textarea"
          placeholder={showPoll ? t('Ask a question...') : quoteNoteId ? t('Add a comment...') : "What's on your mind?"}
          value={content}
          onChange={handleContentChange}
          onKeyDown={handleKeyDown}
          rows={replyTo || quoteNoteId ? 3 : 4}
          disabled={publishing}
        />

        {mentionStart !== null && mentionSuggestions.length > 0 && (
          <div className="mention-suggestions">
            {mentionSuggestions.map(profile => (
              <button
                key={profile.pubkey}
                type="button"
                className="suggestion-item"
                onClick={() => selectMention(profile)}
              >
                {profile.picture ? (
                  <Pic src={profile.picture} className="suggestion-avatar" width={32} height={32} />
                ) : (
                  <span className="suggestion-avatar-placeholder">
                    {(profile.display_name || profile.name || '?').charAt(0).toUpperCase()}
                  </span>
                )}
                <span>{profile.display_name || profile.name || formatAddress(profile.pubkey)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {showPoll && (
        <div className="compose-poll">
          {pollOptions.map((option, i) => (
            <div className="poll-option-row" key={i}>
              <input
                type="text"
                className="poll-option-input"
                placeholder={`Choice ${i + 1}`}
                value={option}
                maxLength={40}
                onChange={(e) => updatePollOption(i, e.target.value)}
                disabled={publishing}
              />
              {i >= 2 && (
                <button
                  type="button"
                  className="poll-option-remove"
                  onClick={() => removePollOption(i)}
                  title={t("Remove choice")}
                >
                  ✕
                </button>
              )}
            </div>
          ))}

          {pollOptions.length < MAX_POLL_OPTIONS && (
            <button type="button" className="poll-add-choice" onClick={addPollOption}>
              + Add choice
            </button>
          )}

          <div className="poll-divider" />

          <div className="poll-section-label">
            Poll type <span className="poll-help" title={t("User Poll: one vote per person. Zap Poll: votes are weighted by zap amount.")}>?</span>
          </div>
          <div className="poll-type-toggle">
            <button
              type="button"
              className={`poll-type-btn ${pollType === 'user' ? 'active' : ''}`}
              onClick={() => setPollType('user')}
            >
              <PersonIcon /> {t("User Poll")}
            </button>
            <button
              type="button"
              className={`poll-type-btn ${pollType === 'zap' ? 'active' : ''}`}
              onClick={() => setPollType('zap')}
            >
              <ZapIcon /> {t("Zap Poll")}
            </button>
          </div>

          <div className="poll-divider" />

          <div className="poll-section-label">{t("Poll length")}</div>
          <div className="poll-length-row">
            <select value={pollDays} onChange={(e) => setPollDays(Number(e.target.value))}>
              {Array.from({ length: 8 }, (_, i) => i).map(d => (
                <option key={d} value={d}>{d} days</option>
              ))}
            </select>
            <select value={pollHours} onChange={(e) => setPollHours(Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, i) => i).map(h => (
                <option key={h} value={h}>{h} hours</option>
              ))}
            </select>
            <select value={pollMinutes} onChange={(e) => setPollMinutes(Number(e.target.value))}>
              {Array.from({ length: 60 }, (_, i) => i).map(m => (
                <option key={m} value={m}>{m} minutes</option>
              ))}
            </select>
          </div>

          <div className="poll-divider" />

          <button type="button" className="poll-remove-btn" onClick={removePoll}>
            🗑 Remove poll
          </button>
        </div>
      )}

      {!showPoll && (() => {
        // Live preview of the composed text. Shown for any post with text —
        // it used to appear only when the content happened to contain a
        // mention or hashtag, so writing an ordinary post looked like the
        // preview was broken.
        const previewParts = renderLivePreview();
        if (previewParts.length === 0) return null;
        return (
          <div className="compose-live-preview">
            <div className="compose-live-preview-label">{t("Preview")}</div>
            <div className="compose-live-preview-text">{previewParts}</div>
          </div>
        );
      })()}

      {!showPoll && (() => {
        // Live preview of media links while typing
        const previewImages = extractImageUrls(content);
        const previewVideos = extractVideoUrls(content);
        const previewEmbeds = extractEmbeds(content);
        // A stream is worth seeing before it is posted too — and since a
        // stream link no longer draws the generic preview card, without this
        // pasting one showed nothing at all
        const previewStreams = extractStreamUrls(content);
        const previewSharedStreams = extractStreamRefs(content);
        if (
          previewImages.length === 0 && previewVideos.length === 0 && previewEmbeds.length === 0
          && previewStreams.length === 0 && previewSharedStreams.length === 0
        ) {
          return null;
        }
        return (
          <div className="compose-preview">
            {previewImages.map(url => (
              <img
                key={url}
                src={url}
                alt={t("Preview")}
                className="compose-preview-img"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                              loading="lazy"
                decoding="async"
              />
            ))}
            {previewVideos.map(url => (
              <VideoPlayer key={url} src={url} className="compose-preview-video" />
            ))}
            {previewEmbeds.map(embed => (
              <MediaEmbed key={`${embed.kind}:${embed.id}`} embed={embed} />
            ))}
            {previewStreams.map(url => (
              <InlineStreamPlayer key={url} src={url} className="compose-preview-video" />
            ))}
            {previewSharedStreams.map(({ url, naddr }) => (
              <InlineLiveStream key={naddr} naddr={naddr} href={url} />
            ))}
          </div>
        );
      })()}

      {!showPoll && previewLinkUrl && (
        <div className="compose-preview">
          <LinkPreviewCard url={previewLinkUrl} />
        </div>
      )}

      {uploads.length > 0 && (
        <div className="compose-upload-status">
          {uploads.map(u => (
            <div key={u.name} className="compose-upload-row">
              <span className="compose-upload-name">{u.name}</span>
              <div className="compose-upload-bar">
                <div className="compose-upload-bar-fill" style={{ width: `${u.progress}%` }} />
              </div>
              <span className="compose-upload-pct">{u.progress}%</span>
            </div>
          ))}
        </div>
      )}

      {writing.length > 0 && (
        // Where the note is going, as it goes: each relay lights up when it
        // takes it, and dims when it will not
        <div className="compose-writing" title={t("Relays this is being written to")}>
          {writing.map(relay => (
            <span key={relay.url} className={`compose-writing-relay ${relay.state}`}>
              <RelayMark url={relay.url} />
            </span>
          ))}
          <span className="compose-writing-count">
            {writing.filter(r => r.state === 'took').length}/{writing.length}
          </span>
        </div>
      )}

      <div className="compose-actions">
        <div className="compose-actions-left">
          {!showPoll && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                hidden
                onChange={handleFileSelect}
              />
              <button
                type="button"
                className="compose-media-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploads.length > 0}
                title={t("Add photo/video")}
              >
                <ImageIcon />
              </button>
              {/* Something already on your own servers, rather than sending
                  the same picture up a second time */}
              <span className="compose-library-wrapper" ref={library.containerRef}>
                <button
                  ref={library.triggerRef}
                  type="button"
                  className="compose-media-btn"
                  onClick={() => {
                    if (showLibrary) { setShowLibrary(false); return; }
                    library.openPopup();
                    setShowLibrary(true);
                  }}
                  disabled={uploads.length > 0}
                  title={t("Pick from your media")}
                >
                  🗂
                </button>
                {showLibrary && library.render(
                  <div className="media-library-popup" ref={library.popupRef} style={library.style}>
                    <MediaLibraryPicker
                      onClose={() => setShowLibrary(false)}
                      onPick={(url) => {
                        const separator = contentRef.current && !contentRef.current.endsWith('\n') ? '\n' : '';
                        updateContent(`${contentRef.current}${separator}${url} `);
                      }}
                    />
                  </div>
                )}
              </span>
              {mediaServers.length > 1 && (
                <select
                  className="compose-server-select"
                  value={targetServer}
                  onChange={(e) => setTargetServer(e.target.value)}
                  title={t("Media server to upload to")}
                  disabled={uploads.length > 0}
                >
                  <option value="">{t("Auto (try all)")}</option>
                  {mediaServers.map(s => (
                    <option key={s.url} value={s.url}>{s.url.replace(/^https?:\/\//, '')}</option>
                  ))}
                </select>
              )}
            </>
          )}
          {!replyTo && !quoteNoteId && !showPoll && (
            <button
              type="button"
              className="compose-poll-btn"
              onClick={() => setShowPoll(true)}
              title={t("Add poll")}
            >
              <PollIcon />
            </button>
          )}
          <div className="compose-emoji-wrapper" ref={emojiPicker.containerRef}>
            <button
              ref={emojiPicker.triggerRef}
              type="button"
              className="compose-emoji-btn"
              onClick={() => {
                if (showEmojiPicker) {
                  setShowEmojiPicker(false);
                  return;
                }
                emojiPicker.openPopup();
                setShowEmojiPicker(true);
              }}
              title={t("Add emoji")}
            >
              😊
            </button>
            {showEmojiPicker && emojiPicker.render(
              <div className="compose-emoji-popup" ref={emojiPicker.popupRef} style={emojiPicker.style}>
                <EmojiPicker onSelect={insertEmoji} />
              </div>
            )}
          </div>
          <div className="compose-emoji-wrapper" ref={gifPicker.containerRef}>
            <button
              ref={gifPicker.triggerRef}
              type="button"
              className="compose-emoji-btn compose-gif-btn"
              onClick={() => {
                if (showGifPicker) {
                  setShowGifPicker(false);
                  return;
                }
                gifPicker.openPopup();
                setShowGifPicker(true);
              }}
              title={t("Add a GIF")}
            >
              {t("GIF")}
            </button>
            {showGifPicker && gifPicker.render(
              <div className="compose-emoji-popup" ref={gifPicker.popupRef} style={gifPicker.style}>
                <GifPicker onSelect={insertGif} />
              </div>
            )}
          </div>
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!content.trim() || publishing || uploads.length > 0 || (showPoll && pollOptions.filter(o => o.trim()).length < 2)}
        >
          {publishing ? t('Publishing...') : showPoll ? t('Post') : (replyTo ? t('Reply') : quoteNoteId ? t('Quote') : t('Publish'))}
        </button>
      </div>
    </form>
  );
};

export default ComposeNote;
