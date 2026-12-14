import React from 'react';
import { t } from './index';

/**
 * A translated sentence with elements inside it — a link, a code sample —
 * written as {name} in the English and put in place here, so the sentence
 * is translated whole rather than in pieces around them.
 */
export function tx(english: string, parts: Record<string, React.ReactNode>): React.ReactNode {
  const text = t(english);
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(/\{(\w+)\}/g)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(<React.Fragment key={at}>{match[1] in parts ? parts[match[1]] : match[0]}</React.Fragment>);
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
