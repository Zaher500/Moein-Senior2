import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Banner } from './Banner';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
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

  it('can be dismissed, and pauses while hovered', () => {
    vi.useFakeTimers();
    const trigger = renderWithTrigger({ message: 'Hello', durationMs: 1000 });
    act(() => trigger.click());

    const toast = screen.getByText('Hello').parentElement!;
    act(() => {
      toast.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText('Hello')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
    expect(screen.queryByText('Hello')).not.toBeInTheDocument();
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
  });
});
