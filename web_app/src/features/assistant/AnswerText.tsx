import { useMemo, useRef, useState } from 'react';
import Markdown, { type Marks } from '../../shared/ui/Markdown';
import type { Source } from './api';
import { citedLectures, splitAtMarks, withoutMarks, type CitedLecture } from './citations';
import { CopyButton } from './CopyButton';
import { FileReference } from './FileReference';
import { fileRefSplitter, type FileRef } from './fileRefs';
import { SourceCard, SourceChip, SourceList, SourcesContext } from './Sources';

export interface AnswerTextProps {
  text: string;
  /** What the answer was given. Its [n] marks become chips, the lectures they stand for are listed, and the files it names become labels. */
  sources?: readonly Source[] | null;
  /** More text is still coming: marked busy, and it cannot be copied yet. Answers arrive whole today. */
  growing?: boolean;
}

const NONE: readonly Source[] = [];

/** A mark's id is a source's number, or a file reference as JSON. */
const AnswerMark = ({ id }: { id: string }) => (/^\d+$/.test(id) ? <SourceChip n={Number(id)} /> : <FileReference {...(JSON.parse(id) as FileRef)} />);

/** Cuts a text at its file references first: a file's name can have brackets of its own. */
function marksFor(sources: readonly Source[], refs: ReadonlySet<number>): Marks | undefined {
  if (sources.length === 0) return undefined;
  const splitFiles = fileRefSplitter(sources.flatMap((s) => (s.type === 'attachment' ? [s.original_name] : []))) ?? ((text) => [text]);
  const numbers = (text: string) => splitAtMarks(text, refs).map((part) => (typeof part === 'string' ? part : part.map((n) => ({ id: String(n) }))));
  return {
    split: (text) => splitFiles(text).flatMap((part) => (typeof part === 'string' ? numbers(part) : [part.map((ref) => ({ id: JSON.stringify(ref), wide: true }))])),
    Mark: AnswerMark,
  };
}

/** The code for this is loaded apart from the page (AnswerView.tsx): the first question does not need it. */
export default function AnswerText({ text, sources, growing = false }: AnswerTextProps) {
  const given = sources ?? NONE;
  const refs = useMemo(() => new Set(given.flatMap((s) => (s.type === 'course' ? [s.ref] : []))), [given]);
  const marks = useMemo(() => marksFor(given, refs), [given, refs]);
  const lectures = useMemo(() => citedLectures(text, given), [text, given]);
  const [card, setCard] = useState<{ lecture: CitedLecture; from: HTMLElement } | null>(null);
  const closed = useRef<{ from: HTMLElement | null; at: number }>({ from: null, at: 0 });
  const context = useMemo(
    () => ({
      lectures,
      open: (lecture: CitedLecture, from: HTMLElement) => {
        // The press that closed the card must not open it again.
        if (closed.current.from === from && performance.now() - closed.current.at < 300) return;
        setCard({ lecture, from });
      },
    }),
    [lectures],
  );
  const close = () => {
    closed.current = { from: card?.from ?? null, at: performance.now() };
    setCard(null);
  };
  return (
    <>
      <SourcesContext value={context}>
        <Markdown markdown={text} marks={marks} />
      </SourcesContext>
      {given.length > 0 && <SourceList sources={given} lectures={lectures} onOpen={context.open} />}
      {card && <SourceCard key={card.lecture.key} {...card} onClose={close} />}
      {!growing && <CopyButton text={withoutMarks(text, refs)} />}
    </>
  );
}
