import { useImperativeHandle, useLayoutEffect, useRef, type ButtonHTMLAttributes, type Ref } from 'react';
import { cn } from '../lib/cn';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline' | 'tonal';
type Size = 'md' | 'sm';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Disables the button and shows a spinner; the label stays so the width does not jump. */
  loading?: boolean;
  icon?: IconName;
  fullWidth?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary hover:opacity-90',
  secondary: 'border border-outline-variant bg-surface text-primary hover:bg-surface-container-low',
  ghost: 'text-primary hover:bg-surface-container',
  /** The one highlighted action in a list row (Open). */
  tonal: 'bg-primary-container text-on-primary-container hover:opacity-90',
  danger: 'bg-error text-on-error hover:opacity-90',
  /** Delete next to other outlined buttons: outlined, in the error colour. */
  dangerOutline: 'border border-outline-variant bg-surface text-error hover:bg-error-container hover:text-on-error-container',
};

const sizes: Record<Size, string> = {
  md: 'px-4 py-2.5 text-label-lg',
  sm: 'px-3 py-1.5 text-label-md',
};

/** The button look, for elements that must not be a <button> (a router Link that navigates). */
export function buttonClass({
  variant = 'primary',
  size = 'md',
  fullWidth,
  className,
}: { variant?: Variant; size?: Size; fullWidth?: boolean; className?: string } = {}) {
  return cn(
    // Press feedback: a slight shrink (120 ms), off when the OS asks for less motion.
    'inline-flex items-center justify-center gap-2 rounded-md transition-[opacity,background-color,transform] duration-(--motion-state) ease-state',
    'motion-safe:not-disabled:active:scale-[0.98]',
    'disabled:cursor-not-allowed disabled:opacity-60',
    variants[variant],
    sizes[size],
    fullWidth && 'w-full',
    className,
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  fullWidth,
  disabled,
  className,
  children,
  type = 'button',
  ref,
  ...rest
}: ButtonProps) {
  const button = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => button.current!, []);
  // The browser takes the focus away from a disabled button. It is given back when the button can be pressed
  // again, before a dialog that opens then looks where to return the focus to.
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    if (loading) hadFocus.current = document.activeElement === button.current;
    else if (hadFocus.current) {
      hadFocus.current = false;
      if (document.activeElement === document.body) button.current?.focus({ preventScroll: true });
    }
  }, [loading]);
  return (
    <button
      ref={button}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, fullWidth, className })}
      {...rest}
    >
      {loading ? <Spinner /> : icon ? <Icon name={icon} size={18} /> : null}
      {children}
    </button>
  );
}
