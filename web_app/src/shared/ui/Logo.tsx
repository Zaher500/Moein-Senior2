import { Icon } from './Icon';

/** App mark + name. The name comes from the caller so it follows the current language. */
export function Logo({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="flex size-9 items-center justify-center rounded-md bg-primary text-on-primary">
        <Icon name="menuBook" size={20} />
      </span>
      <span className="font-headline text-headline-sm text-primary">{name}</span>
    </span>
  );
}
