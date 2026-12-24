import { useEffect, useEffectEvent, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

// The lecture summary (Markdown from the Summarizer), loaded only when a summary is shown
// (React.lazy in SummaryPanel), so react-markdown stays out of every other page.
//
// - Raw HTML in the Markdown is dropped (skipHtml; no rehype-raw), so it never becomes live markup.
// - Link URLs go through react-markdown's default urlTransform, which empties javascript:,
//   vbscript: and data: URLs; such a link is shown as plain text. Links open in a new tab
//   without access to this page.
// - Images are never loaded: an image shows its alt text only.
// - Table cells keep a minimum width, so a wide table scrolls in its own box on small screens.
// - Each block reads in its own direction, so an English paragraph inside an Arabic summary (or
//   the reverse) reads its own way. Code is always LTR.
//   - Paragraphs, headings and cells use dir="auto" (first strong letter of their own text).
//   - Lists, blockquotes and tables can't: dir="auto" skips every descendant that has a dir of its
//     own, so an Arabic list of dir="auto" paragraphs resolved to LTR and its bullets and padding
//     went to the wrong side. They get dir="rtl"/"ltr" from the first strong letter of their whole
//     text (code left out), computed here from the syntax tree.
//   - List items have no dir: the bullet stays on the list's side and the item's lines follow the
//     list's edge, while unicode-bidi: plaintext orders each item's text by its own first letter.
// - Headings start at h4: the page already has h1 (app bar), h2 (lecture) and h3 (Summary). The
//   summary's top level becomes h4 whatever it is (## or #), and the rest keeps its steps.

interface MdNode {
  type: string;
  depth?: number;
  children?: MdNode[];
}

const FIRST_LEVEL = 4;

/** Remark plugin: moves every heading so the highest one is an h4 (never deeper than h6). */
function shiftHeadings() {
  return (tree: MdNode) => {
    const headings: MdNode[] = [];
    const walk = (node: MdNode) => {
      if (node.type === 'heading') headings.push(node);
      node.children?.forEach(walk);
    };
    walk(tree);
    const top = Math.min(...headings.map((h) => h.depth ?? 6));
    for (const h of headings) h.depth = Math.min(6, (h.depth ?? 6) - top + FIRST_LEVEL);
  };
}

/** The bits of a hast (HTML syntax tree) node that the direction check reads. */
interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  children?: HastNode[];
}

const LETTER = /\p{L}/u;
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const SKIPPED = new Set(['code', 'pre']);

/**
 * The direction of a block's first strong letter, like dir="auto" but looking through
 * descendants that set their own dir. Undefined when there is no letter (the page's direction).
 */
export function blockDirection(node: unknown): 'rtl' | 'ltr' | undefined {
  const walk = (n: HastNode): 'rtl' | 'ltr' | undefined => {
    if (n.type === 'text' && n.value) {
      const letter = [...n.value].find((ch) => LETTER.test(ch));
      if (letter) return RTL_LETTER.test(letter) ? 'rtl' : 'ltr';
      return undefined;
    }
    if (n.type === 'element' && SKIPPED.has(n.tagName ?? '')) return undefined;
    for (const child of n.children ?? []) {
      const found = walk(child);
      if (found) return found;
    }
    return undefined;
  };
  return node ? walk(node as HastNode) : undefined;
}

/** react-markdown passes its syntax-tree `node` to every component: keep it off the DOM. */
function withoutNode<P extends object>(props: P & { node?: unknown }): Omit<P, 'node'> {
  const copy: Record<string, unknown> = { ...props };
  delete copy.node;
  return copy as Omit<P, 'node'>;
}

function heading(Tag: 'h4' | 'h5' | 'h6', className: string) {
  return function Heading(props: ComponentProps<'h1'> & { node?: unknown }) {
    return <Tag {...withoutNode(props)} dir="auto" className={className} />;
  };
}

// Three clear levels: the top one in primary (as in the design), then on-surface, smaller each time.
const h4 = heading('h4', 'mt-8 font-headline text-headline-sm text-primary first:mt-0');
const h5 = heading('h5', 'mt-6 font-headline text-title-md text-on-surface first:mt-0');
const h6 = heading('h6', 'mt-5 text-body-lg font-semibold text-on-surface first:mt-0');

function NewTabLink(props: ComponentProps<'a'> & { node?: unknown }) {
  const { t } = useTranslation();
  const { children, ...rest } = withoutNode(props);
  // The default urlTransform empties unsafe URLs (javascript:, data: …): show those as plain text.
  if (!rest.href) return <span>{children}</span>;
  return (
    <a {...rest} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:no-underline">
      {children}
      <span className="sr-only"> {t('lecture.summary.newTab')}</span>
    </a>
  );
}

function ScrollableTable(props: ComponentProps<'table'> & { node?: unknown }) {
  const { t } = useTranslation();
  // A focusable, labelled scroll area: keyboard users can scroll a wide table too. Its direction
  // (column order, scroll start) follows the table's text.
  return (
    <div role="region" aria-label={t('lecture.summary.table')} tabIndex={0} dir={blockDirection(props.node)} className="my-5 max-w-full overflow-x-auto rounded-md border border-outline-variant">
      {/* Rows divided by a line, no line under the last one (the box has its border). */}
      <table {...withoutNode(props)} className="w-full border-collapse text-body-md leading-normal [&_tr:last-child>td]:border-b-0" />
    </div>
  );
}

/** GFM task lists ("- [x] done") have a checkbox in place of the bullet. */
function listClass(gfmClass: string | undefined, marker: string): string {
  const base = 'mt-4 space-y-2 first:mt-0 marker:text-primary';
  return gfmClass?.includes('contains-task-list') ? `${base} list-none ps-0` : `${base} ${marker} ps-6`;
}

/** The checkbox of a task-list item: read-only (GFM renders it disabled), with space before the text. */
function TaskCheckbox(props: ComponentProps<'input'> & { node?: unknown }) {
  return <input {...withoutNode(props)} disabled className="me-2 size-4 align-[-0.15em] accent-primary" />;
}

const components: Components = {
  // After shiftHeadings only h4–h6 occur; h1–h3 are mapped down just in case.
  h1: h4,
  h2: h4,
  h3: h4,
  h4,
  h5,
  h6,
  p: (props) => <p {...withoutNode(props)} dir="auto" className="mt-4 first:mt-0" />,
  ul: (props) => <ul {...withoutNode(props)} dir={blockDirection(props.node)} className={listClass(props.className, 'list-disc')} />,
  ol: (props) => <ol {...withoutNode(props)} dir={blockDirection(props.node)} className={listClass(props.className, 'list-decimal')} />,
  li: (props) => <li {...withoutNode(props)} className="text-align-match-parent [unicode-bidi:plaintext]" />,
  input: TaskCheckbox,
  blockquote: (props) => (
    <blockquote {...withoutNode(props)} dir={blockDirection(props.node)} className="mt-4 border-s-4 border-outline-variant ps-4 text-on-surface-variant" />
  ),
  table: ScrollableTable,
  th: (props) => <th {...withoutNode(props)} dir="auto" className="min-w-32 border-b border-outline-variant bg-surface-container-low px-4 py-2.5 text-start font-semibold text-on-surface-variant [overflow-wrap:normal]" />,
  td: (props) => <td {...withoutNode(props)} dir="auto" className="min-w-32 border-b border-outline-variant px-4 py-2.5 align-top [overflow-wrap:normal]" />,
  pre: (props) => (
    <pre {...withoutNode(props)} dir="ltr" className="mt-4 whitespace-pre-wrap break-words rounded-sm bg-surface-container p-3 text-start font-mono text-body-sm" />
  ),
  code: (props) => <code {...withoutNode(props)} dir="ltr" className="rounded-sm bg-surface-container px-1 font-mono text-[0.9em]" />,
  a: NewTabLink,
  hr: () => <hr className="my-6 border-outline-variant" />,
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

export default function SummaryMarkdown({ markdown, onRendered }: { markdown: string; onRendered?: () => void }): ReactNode {
  // After the first commit: the summary is in the DOM (the PDF thumbnail waits for this).
  const rendered = useEffectEvent(() => onRendered?.());
  useEffect(() => rendered(), []);
  return (
    // About 70 characters a line, with room between the lines.
    <div className="max-w-[70ch] text-body-lg leading-[1.75] text-on-surface [overflow-wrap:anywhere]">
      <Markdown remarkPlugins={[remarkGfm, shiftHeadings]} components={components} skipHtml>
        {markdown}
      </Markdown>
    </div>
  );
}
