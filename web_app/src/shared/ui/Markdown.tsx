import { useEffect, useEffectEvent, useMemo, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../lib/cn';
import { dirOf, isArabicAfterEnglish, textDirection } from '../lib/textDirection';

// Markdown from the backend: a lecture summary or an answer of the assistant. Loaded only where one
// is shown (React.lazy in SummaryPanel and AnswerView), so react-markdown stays out of every other page.
//
// - Raw HTML in the Markdown is dropped (skipHtml; no rehype-raw), so it never becomes live markup.
// - Link URLs go through react-markdown's default urlTransform, which empties javascript:,
//   vbscript: and data: URLs; such a link is shown as plain text. Links open in a new tab
//   without access to this page.
// - Images are never loaded: an image shows its alt text only.
// - Table cells keep a minimum width, so a wide table scrolls in its own box on small screens.
// - Each block reads in its own direction, so an English paragraph inside an Arabic text (or
//   the reverse) reads its own way. Code is always LTR.
//   - Paragraphs, headings and cells use dir="auto" (first strong letter of their own text).
//   - Everywhere: a text that starts with an English word but is mostly Arabic ("TCP ينشئ…") is RTL
//     (shared/lib/textDirection.ts).
//   - Lists, blockquotes and tables can't: dir="auto" skips every descendant that has a dir of its
//     own, so an Arabic list of dir="auto" paragraphs resolved to LTR and its bullets and padding
//     went to the wrong side. They get dir="rtl"/"ltr" from their first item or row (code
//     left out), computed here from the syntax tree.
//   - Cells keep to their column's side (the table's start, or the side the Markdown asks for), so an
//     English cell sits under its Arabic header; only the text inside follows its own direction.
//   - List items have no dir: the bullet stays on the list's side and the item's lines follow the
//     list's edge, while unicode-bidi: plaintext orders each item's text by its own first letter.
// - Headings start at h4: the page already has h1 (app bar), h2 (lecture, conversation) and h3 (Summary, Moein). The
//   text's top level becomes h4 whatever it is (## or #), and the rest keeps its steps.
// - `marks`: parts of the text (such as "[1]") that are drawn as something else, never inside code or links.

interface MdNode {
  type: string;
  depth?: number;
  value?: string;
  label?: string;
  wide?: boolean;
  data?: object;
  children?: MdNode[];
}

export interface Mark {
  /** What `Mark` below draws it from. */
  id: string;
  /** Too wide to stay with the word before it. */
  wide?: boolean;
}
export interface Marks {
  /** The text cut at its marks: strings, and the marks of each place. */
  split: (text: string) => Array<string | Mark[]>;
  Mark: ComponentType<{ id: string }>;
}

const textNode = (value: string): MdNode => ({ type: 'text', value });
const NBSP = '\u00a0';
/** Longer words and pieces of code can break, or they would not fit on a phone. */
const LONGEST = 24;
/** As many marks stay together. */
const MOST_MARKS = 3;

/** Takes the last word (and the space after it) out of `nodes`, also from inside bold or italics. */
function takeLastWord(nodes: MdNode[]): MdNode[] {
  const last = nodes.at(-1);
  if (last?.type === 'text') {
    const [end, word, space] = /(\S*)(\s*)$/.exec(last.value!)!;
    const kept = word.slice(-LONGEST);
    last.value = last.value!.slice(0, last.value!.length - end.length) + word.slice(0, word.length - kept.length);
    if (!last.value) nodes.pop();
    return [...(kept ? [] : takeLastWord(nodes)), textNode(kept + (space && NBSP))];
  }
  if (last?.type === 'strong' || last?.type === 'emphasis') {
    const children = takeLastWord(last.children!);
    if (last.children!.length === 0) nodes.pop();
    return children.length > 0 ? [{ ...last, children }] : [];
  }
  return last?.type === 'inlineCode' && last.value!.length <= LONGEST ? [nodes.pop()!] : [];
}

/**
 * A mark stays on the line of the word before it, and the full stop or comma after it stays too. A
 * no-break space is not enough: browsers may always break beside a box in the text (CSS Text, 5.1).
 */
function keepTogether(nodes: MdNode[]): MdNode[] {
  const out: MdNode[] = [];
  const rest = [...nodes];
  for (let node = rest.shift(); node; node = rest.shift()) {
    if (node.type !== 'mark') {
      out.push(node);
      continue;
    }
    const children = [...(node.wide ? [] : takeLastWord(out)), node];
    for (let marks = 1; rest.length > 0; marks += 1) {
      const space = rest[0].type === 'text' && /^\s+$/.test(rest[0].value!);
      const next = rest[space ? 1 : 0];
      if (next?.type !== 'mark' || next.wide || marks === MOST_MARKS) break;
      children.push(...(space ? [textNode(NBSP)] : []), next);
      rest.splice(0, space ? 2 : 1);
    }
    const after = rest[0]?.type === 'text' && /^\p{P}+/u.exec(rest[0].value!)?.[0];
    if (after) {
      children.push(textNode(after));
      rest[0] = textNode(rest[0].value!.slice(after.length));
    }
    out.push({ type: 'together', data: { hName: 'span', hProperties: { className: ['whitespace-nowrap'] } }, children });
  }
  return out;
}

/** Remark plugin: a mark becomes a <cite> with its id. Code has no text nodes, so it is left alone. */
function drawMarks({ split }: Marks) {
  const nodesOf = (text: string) =>
    split(text).flatMap((part): MdNode[] =>
      typeof part === 'string' ? [textNode(part)] : part.map(({ id, wide }) => ({ type: 'mark', wide, data: { hName: 'cite', hProperties: { id } }, children: [] })),
    );
  const walk = (node: MdNode) => {
    const children = node.children?.flatMap((child) => {
      // "[1]" is a link when the text also defines it ("[1]: …"), as some answers do at their end.
      if (child.type === 'linkReference' && typeof split(`[${child.label}]`)[0] !== 'string') return nodesOf(`[${child.label}]`);
      if (child.type === 'text') return nodesOf(child.value ?? '');
      if (child.type !== 'link' && child.type !== 'linkReference') walk(child);
      return [child];
    });
    if (children) node.children = keepTogether(children);
  };
  return () => walk;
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

const SKIPPED = new Set(['code', 'pre']);

/** The text of a block, through descendants that set their own dir; code left out. */
function textOf(node: unknown): string {
  const walk = (n: HastNode): string => {
    if (n.type === 'text') return n.value ?? '';
    if (n.type === 'element' && SKIPPED.has(n.tagName ?? '')) return ' ';
    return (n.children ?? []).map(walk).join('');
  };
  return node ? walk(node as HastNode) : '';
}

const HOLDERS = new Set(['ul', 'ol', 'blockquote', 'table', 'thead', 'tbody']);

/**
 * The direction of a whole block (list, quote, table) is that of its first item, paragraph or row,
 * whatever comes after it. Undefined without letters: the page's direction.
 */
export function blockDirection(node: unknown): 'rtl' | 'ltr' | undefined {
  for (const child of (node as HastNode | undefined)?.children ?? []) {
    // An item without the lists inside it, unless it holds nothing else.
    const own = child.tagName === 'li' ? { ...child, children: child.children?.filter((c) => !HOLDERS.has(c.tagName ?? '')) } : child;
    const found = (HOLDERS.has(child.tagName ?? '') ? undefined : textDirection(textOf(own))) ?? (child.type === 'element' && !SKIPPED.has(child.tagName ?? '') ? blockDirection(child) : undefined);
    if (found) return found;
  }
  return undefined;
}

/** react-markdown passes its syntax-tree `node` to every component: keep it off the DOM. */
function withoutNode<P extends object>(props: P & { node?: unknown }): Omit<P, 'node'> {
  const copy: Record<string, unknown> = { ...props };
  delete copy.node;
  return copy as Omit<P, 'node'>;
}

function heading(Tag: 'h4' | 'h5' | 'h6', className: string) {
  return function Heading(props: ComponentProps<'h1'> & { node?: unknown }) {
    return <Tag {...withoutNode(props)} dir={dirOf(textOf(props.node))} className={className} />;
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
  p: (props) => <p {...withoutNode(props)} dir={dirOf(textOf(props.node))} className="mt-4 first:mt-0" />,
  ul: (props) => <ul {...withoutNode(props)} dir={blockDirection(props.node)} className={listClass(props.className, 'list-disc')} />,
  ol: (props) => <ol {...withoutNode(props)} dir={blockDirection(props.node)} className={listClass(props.className, 'list-decimal')} />,
  li: (props) => (
    <li
      {...withoutNode(props)}
      className={cn('text-align-match-parent [&>ol]:mt-2! [&>ul]:mt-2!', !isArabicAfterEnglish(textOf(props.node)) && '[unicode-bidi:plaintext]')}
    />
  ),
  input: TaskCheckbox,
  blockquote: (props) => (
    <blockquote {...withoutNode(props)} dir={blockDirection(props.node)} className="mt-4 border-s-4 border-outline-variant ps-4 text-on-surface-variant" />
  ),
  table: ScrollableTable,
  th: (props) => <th {...withoutNode(props)} dir={dirOf(textOf(props.node))} className="min-w-32 border-b border-outline-variant bg-surface-container-low px-4 py-2.5 font-semibold text-on-surface-variant text-align-match-parent [overflow-wrap:normal]" />,
  td: (props) => <td {...withoutNode(props)} dir={dirOf(textOf(props.node))} className="min-w-32 border-b border-outline-variant px-4 py-2.5 align-top text-align-match-parent [overflow-wrap:normal]" />,
  pre: (props) => (
    <pre {...withoutNode(props)} dir="ltr" className="mt-4 whitespace-pre-wrap break-words rounded-sm bg-surface-container p-3 text-start font-mono text-body-sm [&>code]:block [&>code]:bg-transparent [&>code]:p-0" />
  ),
  code: (props) => <code {...withoutNode(props)} dir="ltr" className="rounded-sm bg-surface-container px-1 font-mono text-[0.9em]" />,
  a: NewTabLink,
  hr: () => <hr className="my-6 border-outline-variant" />,
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

export default function Markdown({ markdown, onRendered, marks }: { markdown: string; onRendered?: () => void; marks?: Marks }): ReactNode {
  // After the first commit: the text is in the DOM (the PDF thumbnail waits for this).
  const rendered = useEffectEvent(() => onRendered?.());
  useEffect(() => rendered(), []);
  const [plugins, parts] = useMemo(() => {
    if (!marks) return [[remarkGfm, shiftHeadings], components];
    const { Mark } = marks;
    return [[remarkGfm, shiftHeadings, drawMarks(marks)], { ...components, cite: ({ id }: ComponentProps<'cite'>) => <Mark id={id!} /> } satisfies Components];
  }, [marks]);
  return (
    // About 70 characters a line, with room between the lines.
    <div className="max-w-[70ch] text-body-lg leading-[1.75] text-on-surface [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={plugins} components={parts} skipHtml>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
