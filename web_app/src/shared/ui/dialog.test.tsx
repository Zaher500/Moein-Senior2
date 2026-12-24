import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { ProgressBar } from './ProgressBar';

const t = i18n.t.bind(i18n);

/** A page with a button that opens a dialog, as callers use it ({open && <Dialog/>}). */
function Harness({ busy = false, onClose }: { busy?: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      {open && (
        <Dialog
          title="Edit course"
          busy={busy}
          onClose={() => {
            onClose?.();
            setOpen(false);
          }}
        >
          <input aria-label="first" />
          <input aria-label="name" data-autofocus />
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('opens as a labelled modal and focuses the data-autofocus element', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'open' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit course' });
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByRole('heading', { level: 2, name: 'Edit course' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'name' })).toHaveFocus();
  });

  it('Escape (cancel) and the × button ask to close; on unmount focus returns to the opener', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'open' });

    await user.click(opener);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();

    await user.click(opener);
    await user.click(screen.getByRole('button', { name: t('common.close') }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(opener).toHaveFocus();
  });

  it('while busy it cannot be closed', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness busy onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'open' }));
    const dialog = screen.getByRole('dialog');

    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(screen.getByRole('button', { name: t('common.close') })).toBeDisabled();
    expect(dialog).toHaveAttribute('aria-busy', 'true');

    // A browser that force-closes on a second Escape: the dialog reopens itself.
    (dialog as HTMLDialogElement).close();
    expect(dialog).toHaveAttribute('open');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  const base = { title: 'Delete “Maths”?', confirmLabel: 'Delete course permanently', onConfirm: () => {}, onClose: () => {} };

  it('is an alertdialog described by its body; focus starts on Cancel', () => {
    render(<ConfirmDialog {...base}>This deletes everything.</ConfirmDialog>);
    const dialog = screen.getByRole('alertdialog', { name: base.title });
    expect(dialog).toHaveAccessibleDescription('This deletes everything.');
    expect(screen.getByRole('button', { name: t('common.cancel') })).toHaveFocus();
  });

  it('shows the error inside the dialog and offers "Try again"', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog {...base} onConfirm={onConfirm} error="Nothing was deleted.">
        Body
      </ConfirmDialog>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was deleted.');
    expect(screen.getByRole('alertdialog')).toContainElement(screen.getByRole('alert'));
    await user.click(screen.getByRole('button', { name: t('common.retry') }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('while busy: both buttons are disabled and the confirm button shows progress', () => {
    render(
      <ConfirmDialog {...base} busy>
        Body
      </ConfirmDialog>,
    );
    expect(screen.getByRole('button', { name: t('common.cancel') })).toBeDisabled();
    const confirm = screen.getByRole('button', { name: base.confirmLabel });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAttribute('aria-busy', 'true');
  });
});

describe('ProgressBar', () => {
  it('exposes a rounded, clamped value', () => {
    const { rerender } = render(<ProgressBar value={42.6} label="Uploading week1.pdf" />);
    const bar = screen.getByRole('progressbar', { name: 'Uploading week1.pdf' });
    expect(bar).toHaveAttribute('aria-valuenow', '43');
    rerender(<ProgressBar value={140} label="Uploading week1.pdf" />);
    expect(bar).toHaveAttribute('aria-valuenow', '100');
  });

  it('has no value when the amount is unknown', () => {
    render(<ProgressBar label="Processing" />);
    expect(screen.getByRole('progressbar', { name: 'Processing' })).not.toHaveAttribute('aria-valuenow');
  });
});
