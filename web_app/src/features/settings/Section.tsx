import type { ReactNode, Ref } from 'react';

interface SectionProps {
  id: string;
  title: string;
  hint?: ReactNode;
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/** One part of the page: what it is about, and beside it (on wide screens) what can be changed. */
export function Section({ id, title, hint, titleRef, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="grid gap-5 rounded-md border border-outline-variant bg-surface p-6 lg:grid-cols-3 lg:gap-8">
      <div className="flex flex-col gap-1">
        <h2 id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="font-headline text-headline-sm text-on-surface outline-none">
          {title}
        </h2>
        {hint && <div className="text-body-sm text-on-surface-variant [overflow-wrap:anywhere]">{hint}</div>}
      </div>
      <div className="lg:col-span-2">{children}</div>
    </section>
  );
}
