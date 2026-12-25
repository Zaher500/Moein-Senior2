import type { ReactNode } from 'react';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import { fileSize, type ChatFile } from './files';

/** One file: a small picture (an icon for a PDF), its name and size. */
export function FileCard({ file, note, className, children }: { file: ChatFile; note?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5 rounded-md border bg-surface p-1.5 text-on-surface', file.why ? 'border-error' : 'border-outline-variant', className)}>
      {file.thumb ? (
        <img src={file.thumb} alt="" className="size-10 shrink-0 rounded-sm bg-surface-container object-cover max-[22.5rem]:hidden" />
      ) : (
        <span className="flex size-10 shrink-0 max-[22.5rem]:hidden items-center justify-center rounded-sm bg-primary-container text-on-primary-container">
          <Icon name={file.kind === 'pdf' ? 'pictureAsPdf' : 'image'} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col pe-1.5 max-[22.5rem]:ps-1.5" title={file.name}>
        <NameText className="text-label-md">{file.name}</NameText>
        <span className="flex text-label-sm text-on-surface-variant">{note ?? <bdi dir="ltr" className="whitespace-nowrap">{fileSize(file.size)}</bdi>}</span>
      </span>
      {children}
    </div>
  );
}
