import { LogoMark } from './LogoMark';

/** App mark on its tile + name (and the tagline, in the sidebar). Texts come from the caller so they follow the current language. */
export function Logo({ name, tagline }: { name: string; tagline?: string }) {
  return (
    <span className="inline-flex items-center gap-3">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-primary text-on-primary">
        <LogoMark className="size-8" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="font-headline text-headline-sm text-primary">{name}</span>
        {tagline && <span className="text-body-sm text-on-surface-variant">{tagline}</span>}
      </span>
    </span>
  );
}
