import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { animateGhostOut, createExitGhost } from '../../shared/lib/exitGhost';
import { Icon } from '../../shared/ui/Icon';

/** Files are over the page: the whole chat takes them. */
export function DropHere() {
  const { t } = useTranslation();
  const area = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = area.current;
    return () => {
      const copy = createExitGhost(node, node?.getBoundingClientRect() ?? null);
      if (copy) animateGhostOut(copy, copy, [{ opacity: getComputedStyle(node!.parentElement!).opacity }, { opacity: 0 }]);
    };
  }, []);
  return (
    <div className="drop-here content-enter pointer-events-none absolute -inset-x-2 inset-y-0 z-20">
      <div ref={area} className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-primary-container text-center text-on-primary-container">
        <Icon name="upload" size={36} />
        <p className="font-headline text-headline-sm">{t('assistant.files.drop')}</p>
        <p className="text-body-md">{t('assistant.files.dropHint')}</p>
      </div>
    </div>
  );
}
