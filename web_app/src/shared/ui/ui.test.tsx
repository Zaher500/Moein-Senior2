import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Banner } from './Banner';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
import { LogoMark } from './LogoMark';
import { Menu } from './Menu';
import { NameText } from './NameText';
import { PasswordField } from './PasswordField';
import { SegmentedControl } from './SegmentedControl';
import { TextField } from './TextField';
import { ToastProvider, useToast, type ToastOptions } from './Toast';

describe('Button', () => {
  it('is disabled and busy while loading, keeping its label', () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('defaults to type="button" so it never submits a form by accident', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button');
  });
});

describe('LogoMark', () => {
  it('is plain shapes: a mask gives each part its own layer, and it is drawn later than its tile while scrolling', () => {
    const { container } = render(<LogoMark />);
    expect(container.querySelectorAll('path').length).toBeGreaterThan(0);
    expect(container.querySelector('mask, clipPath, filter, [mask], [clip-path], [filter], [opacity]')).toBeNull();
  });
});

describe('TextField', () => {
  it('links the label, error and hint to the input', () => {
    render(<TextField label="Email" error="Enter a valid email" hint="We never share it" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email We never share it');
  });

  it('is valid without an error', () => {
    render(<TextField label="Name" />);
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
  });
});

describe('PasswordField', () => {
  it('toggles visibility with an accessible, pressed-state button', async () => {
    const user = userEvent.setup();
    render(<PasswordField label="Password" showLabel="Show password" hideLabel="Hide password" />);
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Checkbox', () => {
  it('toggles when its label is clicked', async () => {
    const user = userEvent.setup();
    render(<Checkbox label="Remember me" />);
    await user.click(screen.getByText('Remember me'));
    expect(screen.getByRole('checkbox', { name: 'Remember me' })).toBeChecked();
  });
});

describe('SegmentedControl', () => {
  function Harness() {
    const [value, setValue] = useState<'light' | 'dark'>('light');
    return (
      <SegmentedControl
        legend="Theme"
        value={value}
        onChange={setValue}
        options={[
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />
    );
  }

  it('is a labelled radio group that changes value', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
    await user.click(screen.getByText('Dark'));
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  });
});

describe('Banner', () => {
  it('uses role alert for errors and status for the rest', () => {
    render(
      <>
        <Banner tone="error">Bad</Banner>
        <Banner tone="success">Good</Banner>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Bad');
    expect(screen.getByRole('status')).toHaveTextContent('Good');
  });
});

describe('Toast', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderWithTrigger(options: ToastOptions) {
    function Trigger() {
      const toast = useToast();
      return <button onClick={() => toast.show(options)}>trigger</button>;
    }
    render(
      <ToastProvider dismissLabel="Dismiss">
        <Trigger />
      </ToastProvider>,
    );
    return screen.getByRole('button', { name: 'trigger' });
  }

  it('shows a message in the polite live region and closes after its delay', () => {
    vi.useFakeTimers();
    const trigger = renderWithTrigger({ message: 'Saved', tone: 'success' });
    act(() => trigger.click());
    const message = screen.getByText('Saved');
    expect(message.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');

    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('announces errors assertively', () => {
    const trigger = renderWithTrigger({ message: 'Offline', tone: 'error' });
    act(() => trigger.click());
    expect(screen.getByText('Offline').closest('[aria-live]')).toHaveAttribute('aria-live', 'assertive');
  });

  it('runs the action and closes', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const trigger = renderWithTrigger({ message: 'Session ended', action: { label: 'Log in', onClick } });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.queryByText('Session ended')).not.toBeInTheDocument();
  });

  it('can be dismissed, and pauses while a mouse moves over it', () => {
    vi.useFakeTimers();
    const trigger = renderWithTrigger({ message: 'Hello', durationMs: 1000 });
    act(() => trigger.click());

    const toast = screen.getByText('Hello').parentElement!;
    fireEvent.pointerMove(toast, { pointerType: 'mouse', movementX: 3, movementY: 0 });
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText('Hello')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
  });

  describe('countdown (undo window)', () => {
    function renderApi() {
      let api!: ReturnType<typeof useToast>;
      function Grab() {
        api = useToast();
        return null;
      }
      render(
        <ToastProvider dismissLabel="Dismiss" secondsLabel={(s) => `${s} sec`}>
          <Grab />
        </ToastProvider>,
      );
      return api;
    }
    const toastEl = () => document.querySelector('[data-toast]') as HTMLElement;
    // A mouse that really moves over the toast (the only pointer that pauses it).
    const pointerOver = () => fireEvent.pointerMove(toastEl(), { pointerType: 'mouse', movementX: 4, movementY: 1 });
    const pointerOut = () => fireEvent.pointerLeave(toastEl(), { pointerType: 'mouse' });
    const reduceMotion = () => {
      const base = window.matchMedia;
      window.matchMedia = (query: string) => ({ ...base(query), matches: query.includes('reduce') });
    };

    it('a mouse moving over it pauses it, and the time left continues afterwards (it does not start again)', () => {
      vi.useFakeTimers();
      const api = renderApi();
      act(() => {
        api.show({ message: 'Deleting', durationMs: 10_000, countdown: true });
      });
      act(() => vi.advanceTimersByTime(4_000));
      pointerOver();
      expect(toastEl()).toHaveAttribute('data-paused');
      act(() => vi.advanceTimersByTime(20_000));
      expect(screen.getByText('Deleting')).toBeInTheDocument();
      pointerOut();
      expect(toastEl()).not.toHaveAttribute('data-paused');
      act(() => vi.advanceTimersByTime(5_999));
      expect(screen.getByText('Deleting')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByText('Deleting')).not.toBeInTheDocument();
    });

    it('keyboard focus pauses it the same way', () => {
      vi.useFakeTimers();
      const api = renderApi();
      act(() => {
        api.show({ message: 'Deleting', durationMs: 10_000, countdown: true, action: { label: 'Undo', onClick: () => {} } });
      });
      act(() => vi.advanceTimersByTime(7_000));
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => screen.getByRole('button', { name: 'Undo' }).focus());
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText('Deleting')).toBeInTheDocument();
      act(() => screen.getByRole('button', { name: 'Undo' }).blur());
      act(() => vi.advanceTimersByTime(2_999));
      expect(screen.getByText('Deleting')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByText('Deleting')).not.toBeInTheDocument();
    });

    it('shows a bar driven by the same timer: paused, it holds the share of time left', () => {
      vi.useFakeTimers();
      const api = renderApi();
      act(() => {
        api.show({ message: 'Deleting', durationMs: 10_000, countdown: true });
      });
      const bar = screen.getByTestId('toast-countdown');
      expect(bar).toHaveAttribute('aria-hidden', 'true');
      act(() => vi.advanceTimersByTime(4_000));
      pointerOver();
      expect(bar.style.transform).toBe('scaleX(0.6)');
      act(() => vi.advanceTimersByTime(30_000));
      expect(bar.style.transform).toBe('scaleX(0.6)');
      expect(screen.queryByTestId('toast-seconds')).not.toBeInTheDocument();
    });

    it('does not pause for a tap, enter events without movement, or focus from a click', () => {
      vi.useFakeTimers();
      const api = renderApi();
      act(() => {
        api.show({ message: 'Deleting', durationMs: 10_000, countdown: true, action: { label: 'Undo', onClick: () => {} } });
      });
      const undo = screen.getByRole('button', { name: 'Undo' });
      // A finger on the toast (touch has no hover; its emulated mouse stays where the finger was).
      fireEvent.pointerMove(toastEl(), { pointerType: 'touch', movementX: 5, movementY: 5 });
      fireEvent.mouseOver(toastEl());
      fireEvent.mouseEnter(toastEl());
      // The pointer was already there: the browser sends enter and move events without movement.
      fireEvent.pointerMove(toastEl(), { pointerType: 'mouse', movementX: 0, movementY: 0 });
      // Focus after a click or tap (not :focus-visible), e.g. focus put back by code.
      fireEvent.pointerDown(document.body, { pointerType: 'mouse' });
      act(() => undo.focus());
      expect(toastEl()).not.toHaveAttribute('data-paused');
      act(() => vi.advanceTimersByTime(9_999));
      expect(screen.getByText('Deleting')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.queryByText('Deleting')).not.toBeInTheDocument();
    });

    it('keyboard focus on a button that goes away stays in the toast (on Close), still paused', () => {
      vi.useFakeTimers();
      const api = renderApi();
      let id = 0;
      act(() => {
        id = api.show({ message: 'Failed', durationMs: 8_000, countdown: true, action: { label: 'Retry', keepOpen: true, onClick: () => {} } });
      });
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => screen.getByRole('button', { name: 'Retry' }).focus());
      act(() => {
        api.update(id, { message: 'Sending', action: undefined, busy: true });
      });
      expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus();
      expect(toastEl()).toHaveAttribute('data-paused');
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByText('Sending')).toBeInTheDocument();
    });

    it('with reduced motion: no bar, the seconds left instead (from the same timer)', () => {
      reduceMotion();
      vi.useFakeTimers();
      const api = renderApi();
      act(() => {
        api.show({ message: 'Deleting', durationMs: 10_000, countdown: true });
      });
      expect(screen.queryByTestId('toast-countdown')).not.toBeInTheDocument();
      expect(screen.getByTestId('toast-seconds')).toHaveTextContent('10 sec');
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByTestId('toast-seconds')).toHaveTextContent('9 sec');
      pointerOver();
      act(() => vi.advanceTimersByTime(5_000));
      expect(screen.getByTestId('toast-seconds')).toHaveTextContent('9 sec');
      pointerOut();
      act(() => vi.advanceTimersByTime(8_000));
      expect(screen.getByTestId('toast-seconds')).toHaveTextContent('1 sec');
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.queryByText('Deleting')).not.toBeInTheDocument();
    });

    it('onExpire replaces closing; update() changes the same toast and a new duration starts a new countdown', () => {
      vi.useFakeTimers();
      const api = renderApi();
      const onClose = vi.fn();
      let id = 0;
      const onExpire = vi.fn(() => api.update(id, { message: 'Sending', busy: true, countdown: false, durationMs: null }));
      act(() => {
        id = api.show({ message: 'Waiting', durationMs: 3_000, countdown: true, onExpire, onClose });
      });
      const element = toastEl();
      act(() => vi.advanceTimersByTime(3_000));
      expect(onExpire).toHaveBeenCalledOnce();
      expect(onClose).not.toHaveBeenCalled();
      expect(toastEl()).toBe(element); // same element, changed in place
      expect(screen.getByText('Sending')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(60_000)); // null: no time limit
      expect(screen.getByText('Sending')).toBeInTheDocument();
      act(() => {
        expect(api.update(id, { message: 'Done', tone: 'success', busy: false, durationMs: 5_000, onExpire: undefined })).toBe(true);
      });
      act(() => vi.advanceTimersByTime(5_000));
      expect(screen.queryByText('Done')).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalledExactlyOnceWith('expired');
      expect(api.update(id, { message: 'gone' })).toBe(false);
    });

    it('an action with keepOpen leaves the toast open; one with an icon is a filled button', async () => {
      const user = userEvent.setup();
      const api = renderApi();
      const onClick = vi.fn();
      act(() => {
        api.show({ message: 'Failed', tone: 'error', action: { label: 'Retry', keepOpen: true, onClick } });
        api.show({ message: 'Deleting', action: { label: 'Undo', icon: 'undo', onClick: () => {} } });
      });
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onClick).toHaveBeenCalledOnce();
      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo' }).className).toContain('bg-primary');
      expect(screen.getByRole('button', { name: 'Retry' }).className).not.toContain('bg-primary');
    });
  });

  describe('close reason', () => {
    function renderApi() {
      let api!: ReturnType<typeof useToast>;
      function Grab() {
        api = useToast();
        return null;
      }
      render(
        <ToastProvider dismissLabel="Dismiss">
          <Grab />
        </ToastProvider>,
      );
      return api;
    }

    it('expired, dismissed, action and cleared, each reported once', () => {
      vi.useFakeTimers();
      const api = renderApi();
      const reasons: string[] = [];
      const log = (name: string) => (reason: string) => reasons.push(`${name}:${reason}`);
      let cleared = 0;
      act(() => {
        api.show({ message: 'A', durationMs: 1000, onClose: log('A') });
        api.show({ message: 'B', durationMs: 9000, onClose: log('B') });
        api.show({ message: 'C', durationMs: 9000, action: { label: 'Undo', onClick: () => {} }, onClose: log('C') });
      });
      act(() => vi.advanceTimersByTime(1000));
      act(() => screen.getAllByRole('button', { name: 'Dismiss' })[0].click());
      act(() => screen.getByRole('button', { name: 'Undo' }).click());
      act(() => {
        cleared = api.show({ message: 'D', onClose: log('D') });
      });
      act(() => {
        api.dismiss(cleared, 'cleared');
        api.dismiss(cleared, 'cleared'); // already gone: no second call
      });
      expect(reasons).toEqual(['A:expired', 'B:dismissed', 'C:action', 'D:cleared']);
    });

    it('a fourth toast pushes out the oldest with "replaced"', () => {
      const api = renderApi();
      const onClose = vi.fn();
      act(() => {
        api.show({ message: '1', onClose });
        api.show({ message: '2' });
        api.show({ message: '3' });
      });
      expect(onClose).not.toHaveBeenCalled();
      act(() => {
        api.show({ message: '4' });
      });
      expect(onClose).toHaveBeenCalledExactlyOnceWith('replaced');
      expect(screen.queryByText('1')).not.toBeInTheDocument();
    });

    it('phones show one toast: a new one replaces it ("replaced": an undo then sends its delete now)', () => {
      const base = window.matchMedia;
      window.matchMedia = (query: string) => ({ ...base(query), matches: query === '(width < 40rem)' });
      const api = renderApi();
      const onClose = vi.fn();
      act(() => {
        api.show({ message: 'Deleting 1', action: { label: 'Undo', onClick: () => {} }, onClose });
      });
      expect(onClose).not.toHaveBeenCalled();
      act(() => {
        api.show({ message: 'Deleting 2' });
      });
      expect(onClose).toHaveBeenCalledExactlyOnceWith('replaced');
      expect(screen.queryByText('Deleting 1')).not.toBeInTheDocument();
      expect(screen.getAllByText(/Deleting/)).toHaveLength(1);
    });
  });
});

describe('Menu', () => {
  function renderMenu() {
    const edit = vi.fn();
    const remove = vi.fn();
    render(
      <>
        <button>before</button>
        <Menu
          label="Options for Week 3"
          items={[
            { label: 'Rename', icon: 'edit', onSelect: edit },
            { label: 'Delete', icon: 'delete', onSelect: remove, danger: true },
          ]}
        />
        <button>after</button>
      </>,
    );
    return { button: screen.getByRole('button', { name: 'Options for Week 3' }), edit, remove };
  }

  it('is a menu button named with the item, closed at first', () => {
    const { button } = renderMenu();
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens on the first item; arrows wrap, Home and End jump; Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    const { button } = renderMenu();
    await user.click(button);
    const menu = screen.getByRole('menu', { name: 'Options for Week 3' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls', menu.id);
    const [rename, del] = screen.getAllByRole('menuitem');
    expect(rename).toHaveFocus();
    expect(del.className).toContain('text-error');
    await user.keyboard('{ArrowDown}');
    expect(del).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(rename).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(del).toHaveFocus();
    await user.keyboard('{Home}');
    expect(rename).toHaveFocus();
    await user.keyboard('{End}');
    expect(del).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('↑ on the button opens on the last item, ↓ on the first', async () => {
    const user = userEvent.setup();
    const { button } = renderMenu();
    button.focus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toHaveFocus();
  });

  it('choosing an item closes the menu, returns focus to the button, then runs the item', async () => {
    const user = userEvent.setup();
    const { button, remove } = renderMenu();
    remove.mockImplementation(() => expect(button).toHaveFocus());
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('Tab, a click outside or the button again close it', async () => {
    const user = userEvent.setup();
    const { button, edit } = renderMenu();
    await user.click(button);
    await user.tab();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'before' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await user.click(button);
    await user.click(button);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(edit).not.toHaveBeenCalled();
  });
});

describe('NameText', () => {
  it('takes its direction from the name and is cut on one line', () => {
    render(<NameText className="block">Lecture 01 - Foundations</NameText>);
    const name = screen.getByText('Lecture 01 - Foundations');
    expect(name).toHaveAttribute('dir', 'auto');
    expect(name.className).toContain('truncate-text');
    expect(name.className).toContain('block');
  });
});
