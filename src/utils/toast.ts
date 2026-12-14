import { t } from '../i18n';
/**
 * Short notices at the foot of the screen: something is happening, it
 * happened, or it did not.
 *
 * Muting someone, following, an extension waiting on a prompt — these took
 * seconds with nothing on screen to say so, and a press that seems to do
 * nothing gets pressed again. Anything can say what it is doing here, and
 * the app draws it in one place (components/Toaster).
 */
export type ToastKind = 'info' | 'pending' | 'success' | 'error';

export interface Toast {
  id: number;
  text: string;
  kind: ToastKind;
}

let toasts: Toast[] = [];
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<(list: Toast[]) => void>();

const tell = () => {
  for (const listener of listeners) listener(toasts);
};

/** How long each kind stays: a pending one until it is settled */
const STAY_MS: Record<ToastKind, number | null> = { info: 3500, success: 3000, error: 6000, pending: null };

function schedule(id: number, kind: ToastKind): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const stay = STAY_MS[kind];
  if (stay !== null) timers.set(id, setTimeout(() => dismissToast(id), stay));
}

export function showToast(text: string, kind: ToastKind = 'info'): number {
  const id = nextId++;
  toasts = [...toasts.slice(-3), { id, text, kind }];
  schedule(id, kind);
  tell();
  return id;
}

/** Change what a notice says — a pending one becoming done, or failed */
export function updateToast(id: number, text: string, kind: ToastKind): void {
  if (!toasts.some(t => t.id === id)) {
    showToast(text, kind);
    return;
  }
  toasts = toasts.map(t => (t.id === id ? { id, text, kind } : t));
  schedule(id, kind);
  tell();
}

export function dismissToast(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toasts = toasts.filter(t => t.id !== id);
  tell();
}

export function onToasts(listener: (list: Toast[]) => void): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => { listeners.delete(listener); };
}

/**
 * Say what is happening while this runs, and how it ended.
 */
export async function withToast<T>(
  work: Promise<T>,
  text: { pending: string; done: string; failed?: string }
): Promise<T> {
  const id = showToast(text.pending, 'pending');
  try {
    const result = await work;
    updateToast(id, text.done, 'success');
    return result;
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    updateToast(id, text.failed ? `${text.failed}${reason ? ` — ${reason}` : ''}` : reason || t('Something went wrong'), 'error');
    throw error;
  }
}

/**
 * A request to the browser extension, said out loud when it is waiting on
 * a person: one that the extension answers by itself comes back in a
 * moment and says nothing, one that has opened a prompt does not.
 */
let waitingOnExtension = 0;
let extensionToast: number | null = null;
/** The last "declined" notice, so the action that failed can say it instead */
let lastDecline: { id: number; at: number; text: string } | null = null;

/**
 * The extension's own "declined" notice, if it has just been shown: taken
 * away and handed back, so the action that failed says it in one notice
 * ("Could not follow X — the extension declined") rather than two.
 */
export function takeExtensionDecline(): string | null {
  if (!lastDecline || Date.now() - lastDecline.at > 3000) return null;
  dismissToast(lastDecline.id);
  const text = lastDecline.text;
  lastDecline = null;
  return text;
}

export async function throughExtension<T>(request: Promise<T>, what = 'request'): Promise<T> {
  let asked = false;
  const timer = setTimeout(() => {
    asked = true;
    waitingOnExtension += 1;
    const text = waitingOnExtension > 1
      ? t('Approve {count} requests in your nostr extension…', { count: waitingOnExtension })
      : t('Approve the {what} in your nostr extension…', { what: t(what) });
    if (extensionToast === null) extensionToast = showToast(text, 'pending');
    else updateToast(extensionToast, text, 'pending');
  }, 700);
  try {
    return await request;
  } catch (error) {
    if (asked) {
      const reason = error instanceof Error ? error.message : '';
      const timedOut = /time|respond/i.test(reason);
      const id = showToast(timedOut ? t('The extension did not answer in time') : t('The extension declined the request'), 'error');
      lastDecline = { id, at: Date.now(), text: timedOut ? t('the extension did not answer in time') : t('the extension declined') };
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (asked) {
      waitingOnExtension -= 1;
      if (waitingOnExtension === 0 && extensionToast !== null) {
        dismissToast(extensionToast);
        extensionToast = null;
      }
    }
  }
}
