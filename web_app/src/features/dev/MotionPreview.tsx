import { useRef, useState, useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';
import { cn } from '../../shared/lib/cn';
import { PAGE_SHIFT_STORAGE_KEY, pageShiftOptionPx, type PageShiftOption } from '../../shared/lib/motion';
import { playPageEnter } from '../../shared/lib/usePageEnter';
import { Button } from '../../shared/ui/Button';
import { ConfirmDeleteDialog } from '../../shared/ui/ConfirmDeleteDialog';
import { SegmentedControl } from '../../shared/ui/SegmentedControl';
import { Skeleton } from '../../shared/ui/Skeleton';
import { useToast } from '../../shared/ui/Toast';

// Dev-only: replays every part of the motion system, so it can be judged before it is committed.
// Option A (8 px) is what the app uses; option B (16 px) is the stronger alternative. "Use in the
// app" switches the real page changes for this browser only (localStorage, development builds).

const listeners = new Set<() => void>();
const readOption = (): PageShiftOption => (localStorage.getItem(PAGE_SHIFT_STORAGE_KEY) === 'b' ? 'b' : 'a');
const optionStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  set: (option: PageShiftOption) => {
    if (option === 'b') localStorage.setItem(PAGE_SHIFT_STORAGE_KEY, 'b');
    else localStorage.removeItem(PAGE_SHIFT_STORAGE_KEY);
    listeners.forEach((listener) => listener());
  },
};

export function MotionPreview({ t }: { t: TFunction }) {
  const toast = useToast();
  const page = useRef<HTMLDivElement>(null);
  const appOption = useSyncExternalStore(optionStore.subscribe, readOption);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [items, setItems] = useState<Array<{ id: number; added: boolean }>>([
    { id: 1, added: false },
    { id: 2, added: false },
  ]);
  const [loading, setLoading] = useState<'idle' | 'loading' | 'loaded'>('idle');

  const replay = (change: number, option: PageShiftOption) => playPageEnter(page.current, change, pageShiftOptionPx(option));

  return (
    <div className="flex flex-col gap-5">
      <p className="text-body-sm text-on-surface-variant">
        {t('styleguide.motionIntro')}{' '}
        {/* The DevTools path is English and reads left to right, also inside Arabic text. */}
        <bdi dir="ltr">{t('styleguide.motionPath')}</bdi>
      </p>

      <div className="flex flex-col gap-2">
        <h3 className="text-label-lg text-on-surface">{t('styleguide.motionPage')}</h3>
        <div className="overflow-hidden rounded-md border border-outline-variant bg-background p-4">
          <div ref={page} className="flex flex-col gap-2 rounded-md border border-outline-variant bg-surface p-4">
            <p className="font-headline text-headline-sm text-on-surface">{t('styleguide.sampleHeading')}</p>
            <p className="text-body-md text-on-surface-variant">{t('styleguide.sampleBody')}</p>
          </div>
        </div>
        {(['a', 'b'] as const).map((option) => (
          <div key={option} className="flex flex-wrap items-center gap-2">
            <span className="w-28 text-label-md text-on-surface-variant">
              {t(option === 'a' ? 'styleguide.motionOptionA' : 'styleguide.motionOptionB')}
            </span>
            <Button size="sm" variant="secondary" onClick={() => replay(1, option)}>
              {t('styleguide.motionDeeper')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => replay(-1, option)}>
              {t('styleguide.motionBack')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => replay(0, option)}>
              {t('styleguide.motionSameLevel')}
            </Button>
          </div>
        ))}
        <SegmentedControl<PageShiftOption>
          legend={t('styleguide.motionUseInApp')}
          value={appOption}
          onChange={optionStore.set}
          options={[
            { value: 'a', label: t('styleguide.motionOptionA') },
            { value: 'b', label: t('styleguide.motionOptionB') },
          ]}
        />
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-label-lg text-on-surface">{t('styleguide.motionSurfaces')}</h3>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setDialogOpen(true)}>
            {t('styleguide.motionDialog')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const id = toast.show({
                message: t('styleguide.motionUndoMessage'),
                durationMs: 10_000,
                countdown: true,
                action: { label: t('styleguide.motionUndo'), icon: 'undo', onClick: () => {} },
                onExpire: () => {
                  toast.update(id, { message: t('styleguide.motionSendingMessage'), busy: true, countdown: false, action: undefined, onExpire: undefined, durationMs: 1500 });
                },
              });
            }}
          >
            {t('styleguide.motionToast')}
          </Button>
        </div>
        {dialogOpen && (
          <ConfirmDeleteDialog
            name={t('styleguide.sampleHeading')}
            body={t('styleguide.motionDialogBody')}
            onConfirm={() => setDialogOpen(false)}
            onClose={() => setDialogOpen(false)}
          />
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-label-lg text-on-surface">{t('styleguide.motionList')}</h3>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li
              key={item.id}
              className={cn(
                'flex items-center justify-between gap-3 rounded-md border border-outline-variant bg-surface px-4 py-2 text-body-md',
                item.added && 'item-enter',
              )}
            >
              {t('styleguide.motionItem', { n: item.id })}
              <Button size="sm" variant="ghost" icon="delete" onClick={() => setItems((all) => all.filter((i) => i.id !== item.id))}>
                {t('common.delete')}
              </Button>
            </li>
          ))}
        </ul>
        <Button
          size="sm"
          variant="secondary"
          icon="add"
          className="self-start"
          onClick={() => setItems((all) => [...all, { id: Math.max(0, ...all.map((i) => i.id)) + 1, added: true }])}
        >
          {t('styleguide.motionAddItem')}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-label-lg text-on-surface">{t('styleguide.motionSkeleton')}</h3>
        <div className="min-h-20 rounded-md border border-outline-variant bg-surface p-4">
          {loading === 'loading' ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : loading === 'loaded' ? (
            <p className="content-enter text-body-md text-on-surface">{t('styleguide.sampleBody')}</p>
          ) : null}
        </div>
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setLoading('loading');
            window.setTimeout(() => setLoading('loaded'), 900);
          }}
        >
          {t('styleguide.motionLoad')}
        </Button>
      </div>

      <p className="text-body-sm text-on-surface-variant">{t('styleguide.motionPress')}</p>
    </div>
  );
}
