// ADF → Jira wiki markup, used once the attachments are uploaded: the description is re-saved through REST v2 with
// `!file.png!` embeds placed right under the "Actual Result" section, so screenshots and the recording show inline.
// (REST v3 ADF can only embed media by Media-API file id, which Jira's attachment API doesn't return; wiki markup
// embeds attachments by file name and Jira converts it to the same rich description.) Pure — unit tested.

type Node = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string }[];
  content?: Node[];
};

export interface EmbedOptions {
  /** Heading text after whose section the media go (the template's Actual Result heading). */
  afterHeading: (headingText: string) => boolean;
  /** Attachments to embed, in order (images and videos): file name, with its pixel size when known. */
  media: MediaRef[];
  /** Heading shown above the embedded media. */
  mediaHeading?: string;
}

const SPECIAL = /([\\*_{}[\]!|^~+?#-])/g;
/** Escape wiki markup characters in plain text. */
export function escWiki(s: string): string {
  return s.replace(SPECIAL, '\\$1');
}

function inline(nodes: Node[] = []): string {
  return nodes
    .map((n) => {
      if (n.type === 'hardBreak') return '\n';
      if (n.type !== 'text') return inline(n.content);
      let t = escWiki(n.text ?? '');
      for (const m of n.marks ?? []) {
        if (m.type === 'strong') t = `*${t}*`;
        else if (m.type === 'em') t = `_${t}_`;
        else if (m.type === 'code') t = `{{${n.text ?? ''}}}`;
      }
      return t;
    })
    .join('');
}

function block(n: Node, depth = 1): string {
  switch (n.type) {
    case 'heading':
      return `h${Number(n.attrs?.level ?? 3)}. ${inline(n.content)}`;
    case 'paragraph':
      return inline(n.content);
    case 'bulletList':
    case 'orderedList': {
      const mark = (n.type === 'bulletList' ? '*' : '#').repeat(depth);
      return (n.content ?? [])
        .map((li) =>
          (li.content ?? [])
            .map((c) =>
              c.type === 'bulletList' || c.type === 'orderedList'
                ? block(c, depth + 1)
                : `${mark} ${block(c)}`,
            )
            .join('\n'),
        )
        .join('\n');
    }
    case 'codeBlock':
      return `{noformat}\n${(n.content ?? []).map((c) => c.text ?? '').join('')}\n{noformat}`;
    case 'rule':
      return '----';
    case 'table':
      return (n.content ?? [])
        .map((row) => {
          const cells = row.content ?? [];
          const head = cells.some((c) => c.type === 'tableHeader');
          const sep = head ? '||' : '|';
          return (
            sep + cells.map((c) => (c.content ?? []).map((x) => block(x)).join(' ') || ' ').join(sep) + sep
          );
        })
        .join('\n');
    default:
      return inline(n.content);
  }
}

import { embedSize, type MediaSize } from '@/shared/mediaSize';

/** A file to show inline: its name and, when known, its pixel size. */
export type MediaRef = string | ({ name: string } & Partial<MediaSize>);

/**
 * Inline embed. With the real size Jira shows it large (up to 1000px, fitted to the column) at the right shape;
 * width and height always go together — a width alone makes Jira guess the height, which squeezes images and lets
 * the video player overlap whatever is above it. Unknown size → Jira's default preview.
 */
export function embed(m: MediaRef): string {
  const ref = typeof m === 'string' ? { name: m } : m;
  const name = ref.name.replace(/[!|]/g, '');
  const s = embedSize(ref.width && ref.height ? { width: ref.width, height: ref.height } : undefined);
  return s ? `!${name}|width=${s.width},height=${s.height}!` : `!${name}!`;
}

/** Whole description as wiki markup, with the media embedded after the matching section (or at the end). */
export function adfToWikiWithMedia(doc: { content: unknown[] }, o: EmbedOptions): string {
  const out: string[] = [];
  const nodes = doc.content as Node[];
  const mediaBlock = () => [
    ...(o.mediaHeading ? [`*${escWiki(o.mediaHeading)}*`] : []),
    o.media.map((m) => embed(m)).join('\n\n'),
  ];
  let inTarget = false;
  let placed = !o.media.length;
  for (const n of nodes) {
    if (n.type === 'heading' || n.type === 'rule') {
      if (inTarget && !placed) {
        out.push(...mediaBlock());
        placed = true;
      }
      inTarget = n.type === 'heading' && o.afterHeading(inline(n.content).replace(/\\(.)/g, '$1'));
    }
    out.push(block(n));
  }
  if (!placed) {
    // No Actual Result section (or it was last): media go before the footer rule if there is one.
    const ruleAt = out.lastIndexOf('----');
    if (ruleAt >= 0) out.splice(ruleAt, 0, ...mediaBlock());
    else out.push(...mediaBlock());
  }
  return out.join('\n\n');
}

export const isMedia = (mimeType: string) => /^(image|video)\//.test(mimeType);
