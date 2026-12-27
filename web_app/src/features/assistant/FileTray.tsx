import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { Icon } from '../../shared/ui/Icon';
import { FileCard } from './FileCard';
import type { ChatFile } from './files';
import { later } from './loadLater';
import type { Tray } from './trayMotion';

/**
 * The files of the next question, above the message box until Send. They can be removed; one that is
 * already in the conversation cannot (the backend has no way to), so it has no button.
 */
export function FileTray({ files, onRemove }: { files: readonly ChatFile[]; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  useTrayMotion(list);
  return (
    <ul ref={list} aria-label={t('assistant.files.label')} hidden={files.length === 0} className={cn(files.length > 0 && 'relative mb-2 flex flex-wrap gap-2')}>
      {files.map((file) => (
        <li key={file.key} data-file={file.key} className="item-enter w-[calc(50%-0.25rem)] min-w-0 sm:w-56">
          <FileCard file={file} note={file.id ? t('assistant.files.inside') : undefined} className="shadow-overlay">
            {!file.id && (
              <button
                type="button"
                aria-label={t('assistant.files.remove', { name: file.name })}
                onClick={() => onRemove(file.key)}
                className="relative me-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-on-surface-variant transition-colors duration-(--motion-state) before:absolute before:-inset-2 before:content-[''] hover:bg-surface-container hover:text-on-surface active:bg-surface-container-high"
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </FileCard>
        </li>
      ))}
    </ul>
  );
}

/** A removed file fades where it was, and the others slide into its place (trayMotion.ts). */
function useTrayMotion(list: RefObject<HTMLUListElement | null>) {
  const before = useRef<Tray>(new Map());
  // After every render: the message box, and the files with it, can have moved for other reasons.
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])] as HTMLElement[];
    // offsetLeft: its place in the list, also while it is still moving there. The list is `relative` for that:
    // without it, the edge it is measured from changes while the list itself glides (boxMotion.ts).
    const now: Tray = new Map(items.map((node) => [node.dataset.file!, { node, rect: node.getBoundingClientRect(), left: node.offsetLeft }]));
    later()?.moveTray(before.current, now);
    before.current = now;
  });
}
