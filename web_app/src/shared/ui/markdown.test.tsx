import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import '../../i18n';
import { setPreferences } from '../../theme/preferences';
import Markdown, { type Marks } from './Markdown';

beforeEach(() => setPreferences({ lang: 'en' }));

const renderMd = (markdown: string) => render(<Markdown markdown={markdown} />).container;

describe('Markdown', () => {
  it('renders GFM tables inside a labelled, focusable scroll area', () => {
    const view = renderMd('| المفهوم | Meaning |\n|---|---|\n| فهرس | Index |\n');
    const region = screen.getByRole('region', { name: 'Table' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region.className).toContain('overflow-x-auto');
    const table = within(region).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'المفهوم' })).toHaveAttribute('dir', 'auto');
    expect(within(table).getByRole('cell', { name: 'Index' })).toHaveAttribute('dir', 'auto');
    expect(view.querySelectorAll('table')).toHaveLength(1);
  });

  it('sets the direction per block, so mixed Arabic and English each read their own way; code stays LTR', () => {
    const view = renderMd('# عنوان\n\nفقرة عربية.\n\nAn English paragraph.\n\n> اقتباس\n\n```\nSELECT * FROM t;\n```\n\nInline `x = 1` code.');
    for (const selector of ['h4', 'p']) {
      for (const element of view.querySelectorAll(selector)) expect(element, selector).toHaveAttribute('dir', 'auto');
    }
    expect(view.querySelector('blockquote')).toHaveAttribute('dir', 'rtl');
    expect(view.querySelector('pre')).toHaveAttribute('dir', 'ltr');
    for (const code of view.querySelectorAll('code')) expect(code).toHaveAttribute('dir', 'ltr');
  });

  // dir="auto" on a list skips its items when they have a dir of their own: an Arabic list resolved
  // to LTR and its bullets stuck out of the text. Lists get an explicit direction from their text.
  it('gives lists and blockquotes the direction of their first letter, through nested blocks; items have none', () => {
    const view = renderMd(
      [
        '- أولاً: **الفهرس**',
        '- ثانياً',
        '  - nested English',
        '  - item',
        '',
        '1. First',
        '2. ثاني',
        '',
        '- `code first` ثم عربي',
        '',
        '> English quote',
        '>',
        '> - عربي',
      ].join('\n'),
    );
    const lists = [...view.querySelectorAll('ul, ol')].map((list) => `${list.tagName}:${list.getAttribute('dir')}`);
    expect(lists).toEqual(['UL:rtl', 'UL:ltr', 'OL:ltr', 'UL:rtl', 'UL:rtl']);
    const [quote] = view.querySelectorAll('blockquote');
    expect(quote).toHaveAttribute('dir', 'ltr');
    for (const item of view.querySelectorAll('li')) {
      expect(item).not.toHaveAttribute('dir');
      expect(item.className).toContain('[unicode-bidi:plaintext]');
    }
    // Ordinary lists keep their marker and start padding.
    expect(view.querySelector('ul')!.className).toMatch(/list-disc.*ps-6/);
    expect(view.querySelector('ol')!.className).toMatch(/list-decimal.*ps-6/);
  });

  it('reads Arabic that starts with an English word from right to left: paragraph, list and item', () => {
    const { container: view } = render(<Markdown markdown={'**TCP** ينشئ اتصالاً أولاً.\n\n- UDP يرسل مباشرة دون أي ضمان\n- HTTP over TCP'} />);
    expect(view.querySelector('p')).toHaveAttribute('dir', 'rtl');
    expect(view.querySelector('ul')).toHaveAttribute('dir', 'rtl');
    const [arabic, english] = view.querySelectorAll('li');
    expect(arabic).not.toHaveClass('[unicode-bidi:plaintext]'); // follows its list
    expect(english).toHaveClass('[unicode-bidi:plaintext]');
  });

  it('leaves the direction to the page when a list has no letters', () => {
    const view = renderMd('- 1\n- 2');
    expect(view.querySelector('ul')).not.toHaveAttribute('dir');
  });

  it('task lists: a read-only checkbox in place of the bullet, no start padding', () => {
    const view = renderMd('- [x] قراءة الفصل\n- [ ] حل التمارين');
    const list = view.querySelector('ul')!;
    expect(list).toHaveAttribute('dir', 'rtl');
    expect(list.className).toContain('list-none');
    expect(list.className).toContain('ps-0');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, false]);
    for (const box of boxes) expect(box).toBeDisabled();
  });

  it('starts headings at h4 (the page has h1–h3) and keeps their steps', () => {
    const hashTop = renderMd('# A\n\n## B\n\n### C\n\n#### D');
    expect([...hashTop.querySelectorAll('h4, h5, h6')].map((h) => `${h.tagName}:${h.textContent}`)).toEqual(['H4:A', 'H5:B', 'H6:C', 'H6:D']);
    expect(hashTop.querySelector('h1, h2, h3')).toBeNull();

    const view = renderMd('## Top\n\n### Sub');
    expect([...view.querySelectorAll('h4, h5, h6')].map((h) => h.tagName)).toEqual(['H4', 'H5']);
  });

  it('does not render raw HTML as live content', () => {
    const view = renderMd(
      'Text <script>window.hacked = true</script> and <b onclick="x()">bold</b>.\n\n<iframe src="https://evil.example"></iframe>\n\n<img src="https://evil.example/x.png" onerror="alert(1)">',
    );
    expect(view.querySelector('script, iframe, b, [onclick], [onerror]')).toBeNull();
    expect(view.querySelector('img')).toBeNull();
    expect((window as { hacked?: boolean }).hacked).toBeUndefined();
  });

  it('removes javascript: links; other links open in a new tab without access to this page', () => {
    const view = renderMd('[bad](javascript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=) [good](https://example.com/notes)');
    // The unsafe ones are plain text, not links.
    expect(view.querySelectorAll('a')).toHaveLength(1);
    expect(screen.getByText('bad').closest('a')).toBeNull();
    expect(view.innerHTML).not.toMatch(/javascript:|data:/);
    const good = screen.getByRole('link', { name: /good/ });
    expect(good).toHaveAttribute('href', 'https://example.com/notes');
    expect(good).toHaveAttribute('target', '_blank');
    expect(good).toHaveAttribute('rel', 'noopener noreferrer');
    expect(good.textContent).toBe('good (opens in a new tab)');
  });

  it('never loads images: only their alt text is shown', () => {
    const view = renderMd('![Diagram of a B-tree](https://example.com/tree.png)\n\n![](https://example.com/tracker.gif)');
    expect(view.querySelector('img')).toBeNull();
    expect(screen.getByText('Diagram of a B-tree')).toBeInTheDocument();
    expect(view.innerHTML).not.toContain('example.com');
  });
});

describe('marks', () => {
  const marks: Marks = {
    split: (text) => text.split(/(\[\w\])/).filter(Boolean).map((part) => (/^\[\w\]$/.test(part) ? [{ id: part[1], wide: part === '[w]' }] : part)),
    Mark: ({ id }) => <b>{id}</b>,
  };
  /** The pieces that cannot break, and the whole text. */
  const pieces = (markdown: string) => {
    const { container } = render(<Markdown markdown={markdown} marks={marks} />);
    return { pieces: [...container.querySelectorAll('.whitespace-nowrap')].map((n) => n.textContent!.replaceAll('\u00a0', ' ')), text: container.textContent!.replaceAll('\u00a0', ' '), container };
  };

  it.each([
    ['One two [1]. Three', ['two 1.']],
    ['عمود في الجدول [1]، ثم', ['الجدول 1،']],
    ['One two[1][2], three', ['two12,']],
    ['One two [1] [2] three', ['two 1 2']],
    ['A **bold word** [1].', ['word 1.']],
    ['A **word** [1].', ['word 1.']],
    ['A `code` [1].', ['code 1.']],
    ['A (two [1])', ['(two 1)']],
    ['One two [w]. Three', ['w.']],
    ['One two [w] [1].', ['w 1.']],
    ['a [1][2][3][4].', ['a 123', '4.']],
    ['[1] first', ['1']],
  ])('%s: a mark stays with its word and its punctuation', (markdown, expected) => {
    const found = pieces(markdown);
    expect(found.pieces).toEqual(expected);
    // Nothing is lost, doubled or moved.
    expect(found.text).toBe(markdown.replace(/\[(\w)\]/g, '$1').replace(/[*`]/g, ''));
  });

  it('a very long word can still break', () => {
    expect(pieces(`${'x'.repeat(150)} [1]`).pieces).toEqual([`${'x'.repeat(24)} 1`]);
  });

  it('bold text keeps its other words, in one place each', () => {
    const { container } = pieces('**bold word** [1]');
    expect([...container.querySelectorAll('strong')].map((n) => n.textContent)).toEqual(['bold ', 'word']);
  });
});
