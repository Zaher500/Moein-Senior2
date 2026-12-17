import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OTP_LENGTH, OtpInput } from './OtpInput';

function Harness({ onComplete }: { onComplete: (code: string) => void }) {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  return (
    <OtpInput
      id="otp"
      digits={digits}
      onChange={setDigits}
      onComplete={onComplete}
      groupLabel="Verification code"
      digitLabel={(i) => `Digit ${i + 1} of 6`}
    />
  );
}

const boxes = () => screen.getAllByRole('textbox') as HTMLInputElement[];
const values = () => boxes().map((b) => b.value).join('');

describe('OtpInput', () => {
  it('renders 6 numeric boxes with one-time-code autofill on the first', () => {
    render(<Harness onComplete={() => {}} />);
    expect(screen.getByRole('group', { name: 'Verification code' })).toHaveAttribute('dir', 'ltr');
    expect(boxes()).toHaveLength(6);
    expect(boxes()[0]).toHaveAttribute('autocomplete', 'one-time-code');
    for (const box of boxes()) expect(box).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByLabelText('Digit 3 of 6')).toBe(boxes()[2]);
  });

  it('typing advances and completes once', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await user.click(boxes()[0]);
    await user.keyboard('123456');
    expect(values()).toBe('123456');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('paste fills every box, converting Arabic digits and dropping separators', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await user.click(boxes()[3]);
    await user.paste('٤٨٢ ٩-١٥');
    expect(values()).toBe('482915');
    expect(onComplete).toHaveBeenCalledWith('482915');
  });

  it('ignores letters; Backspace steps back', async () => {
    const user = userEvent.setup();
    render(<Harness onComplete={() => {}} />);
    await user.click(boxes()[0]);
    await user.keyboard('1a2');
    expect(values()).toBe('12');
    await user.keyboard('{Backspace}');
    expect(boxes()[1]).toHaveValue('');
    await user.keyboard('{Backspace}');
    expect(boxes()[0]).toHaveValue('');
    expect(boxes()[0]).toHaveFocus();
  });

  it('arrow keys move by screen position: Left to the previous box, Right to the next (LTR group in both languages)', async () => {
    const user = userEvent.setup();
    render(<Harness onComplete={() => {}} />);
    await user.click(boxes()[2]);
    await user.keyboard('{ArrowLeft}');
    expect(boxes()[1]).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(boxes()[0]).toHaveFocus(); // stops at the first box
    await user.keyboard('{ArrowRight}');
    expect(boxes()[1]).toHaveFocus();
    await user.click(boxes()[5]);
    await user.keyboard('{ArrowRight}');
    expect(boxes()[5]).toHaveFocus(); // stops at the last box
  });
});
