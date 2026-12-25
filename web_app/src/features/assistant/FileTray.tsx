import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../shared/lib/cn';
import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { canAnimate, EASE_ENTER, MOTION_ENTER_MS } from '../../shared/lib/motion';
import { Icon } from '../../shared/ui/Icon';
import { FileCard } from './FileCard';
import type { ChatFile } from './files';

/**
 * The files of the next question, above the message box until Send. They can be removed; one that is
 * already in the conversation cannot (the backend has no way to), so it has no button.
 */
export function FileTray({ files, onRemove }: { files: readonly ChatFile[]; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  useTrayMotion(list);
  return (
    <ul ref={list} aria-label={t('assistant.files.label')} hidden={files.length === 0} className={cn(files.length > 0 && 'mb-2 flex flex-wrap gap-2')}>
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

/** A removed file fades where it was, and the others slide into its place. */
function useTrayMotion(list: RefObject<HTMLUListElement | null>) {
  const before = useRef(new Map<string, { node: HTMLElement; rect: DOMRect; left: number }>());
  // After every render: the message box, and the files with it, can have moved for other reasons.
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])] as HTMLElement[];
    const now = new Map(items.map((node) => [node.dataset.file!, { node, rect: node.getBoundingClientRect(), left: node.offsetLeft }]));
    for (const [key, { node, left }] of now) {
      // offsetLeft: its place, also while it is still moving there.
      const x = (before.current.get(key)?.left ?? left) - left;
      if (x && canAnimate(node)) node.animate([{ transform: `translateX(${x}px)` }, { transform: 'none' }], { duration: MOTION_ENTER_MS, easing: EASE_ENTER });
    }
    for (const [key, { node, rect }] of before.current) {
      const ghost = now.has(key) ? null : createExitGhost(node, rect);
      if (ghost) animateGhostOut(ghost, ghost, [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.96)' }]);
    }
    before.current = now;
  });
}
