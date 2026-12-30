import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { setPreferences } from '../../theme/preferences';
import { DateField } from './DateField';

const onChange = vi.fn();
function Field({ value: first = '', min = '2026-12-29', today = '2026-12-29', error }: { value?: string; min?: string; today?: string; error?: string }) {
  const [value, setValue] = useState(first);
  return (
    <>
      <DateField
        label="Exam date"
        value={value}
        today={today}
        min={min}
        minNote="Not before the plan"
        hint="in 5 days"
        error={error}
        onChange={(day) => {
          onChange(day);
          setValue(day);
        }}
      />
      <button type="button">After</button>
    </>
  );
}
const field = () => screen.getByRole('button', { name: /^Exam date/ });
const shown = (day: string) => [...screen.getByRole('dialog').querySelectorAll<HTMLElement>(`[data-day="${day}"]`)].find((node) => !node.closest('[inert]'));
const month = () => screen.getByRole('dialog').querySelector('[aria-live]')!.textContent;
const focused = () => (document.activeElement as HTMLElement).dataset.day;
const show = (props: Parameters<typeof Field>[0] = {}) => {
  render(<Field {...props} />);
  return userEvent.setup();
};

beforeEach(() => {
  onChange.mockClear();
  setPreferences({ lang: 'en' });
  document.documentElement.dir = 'ltr';
});

describe('a date field', () => {
  it('says the whole date, and opens on it; choosing closes it and gives the focus back', async () => {
    const user = show({ value: '2027-01-10' });
    expect(field()).toHaveAccessibleName('Exam date Sunday, 10 January 2027');
    expect(field()).toHaveAccessibleDescription('in 5 days');
    await user.click(field());
    expect(month()).toBe('January 2027');
    expect(shown('2027-01-10')).toHaveFocus();
    expect(shown('2027-01-10')!.closest('td')).toHaveAttribute('aria-selected', 'true');
    await user.click(shown('2027-01-12')!);
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-01-12');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleName('Exam date Tuesday, 12 January 2027');
  });

  it('without a date it opens on the first day that can be chosen; days before it, and of other months, cannot', async () => {
    const user = show({ min: '2027-02-10' });
    expect(field()).toHaveTextContent('Choose a date');
    await user.click(field());
    expect(month()).toBe('February 2027');
    expect(focused()).toBe('2027-02-10');
    expect(shown('2027-02-09')).toHaveAttribute('aria-disabled', 'true');
    await user.click(shown('2027-02-09')!);
    expect(shown('2027-01-31')).toBeUndefined(); // seen, but not a button
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getAllByText('Not before the plan').at(-1)).not.toHaveClass('invisible');
    const back = screen.getByRole('button', { name: 'Previous month' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await user.click(back);
    expect(month()).toBe('February 2027');
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(month()).toBe('March 2027');
    expect(screen.getByText('Not before the plan')).not.toHaveClass('invisible'); // the same in every month: no empty line
  });

  it('today is marked and said', async () => {
    const user = show({ min: '2026-12-01', today: '2026-12-29' });
    await user.click(field());
    expect(shown('2026-12-29')).toHaveAttribute('aria-current', 'date');
    expect(shown('2026-12-29')).toHaveAccessibleName('Today, Tuesday, 29 December 2026');
  });

  it('a date that is too early now: it opens where one can be chosen', async () => {
    const user = show({ value: '2026-12-30', min: '2027-01-05', error: 'Too early' });
    expect(field()).toHaveAccessibleDescription('Too early');
    expect(field()).toHaveAttribute('data-invalid', 'true');
    await user.click(field());
    expect(focused()).toBe('2027-01-05');
  });

  it('a far month in a few presses: the title opens the months, the arrows then turn the years', async () => {
    const user = show();
    await user.click(field());
    await user.click(screen.getByRole('button', { name: 'December 2026' }));
    expect(screen.getByRole('button', { name: 'December 2026' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'November 2026' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Next year' }));
    await user.click(screen.getByRole('button', { name: 'Next year' }));
    await user.click(screen.getByRole('button', { name: 'June 2028' }));
    expect(month()).toBe('June 2028');
    expect(focused()).toBe('2028-06-29');
  });

  it('Escape, a press outside and the focus outside close it, and nothing is chosen', async () => {
    const user = show();
    for (const leave of [() => user.keyboard('{Escape}'), () => fireEvent.pointerDown(document.body), () => screen.getByText('After').focus(), () => user.click(field())]) {
      await user.click(field());
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      await leave();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('the keyboard', () => {
  const press = async (user: ReturnType<typeof userEvent.setup>, steps: Array<[key: string, day: string]>) => {
    for (const [key, day] of steps) {
      await user.keyboard(key);
      expect(focused(), key).toBe(day);
    }
  };

  it('days, weeks, months and years; Enter chooses', async () => {
    const user = show({ value: '2027-01-30' });
    field().focus();
    await user.keyboard('{Enter}');
    await press(user, [
      ['{ArrowRight}', '2027-01-31'],
      ['{ArrowRight}', '2027-02-01'], // the first of the next month
      ['{ArrowLeft}', '2027-01-31'],
      ['{PageDown}', '2027-02-28'], // a shorter month
      ['{PageUp}', '2027-01-28'],
      ['{ArrowDown}', '2027-02-04'],
      ['{ArrowUp}', '2027-01-28'],
      ['{Home}', '2027-01-24'], // Sunday
      ['{End}', '2027-01-30'],
      ['{Shift>}{PageDown}{/Shift}', '2028-01-30'],
      ['{Shift>}{PageUp}{/Shift}', '2027-01-30'],
      ['{Shift>}{PageUp}{/Shift}', '2026-12-29'], // not before the first day that can be chosen
      ['{ArrowUp}', '2026-12-22'], // heard, but not chosen
    ]);
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    await press(user, [['{ArrowDown}', '2026-12-29'], ['{ArrowDown}', '2027-01-05']]);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-01-05');
  });

  it('in Arabic the left arrow goes on', async () => {
    document.documentElement.dir = 'rtl';
    document.body.style.direction = 'rtl'; // jsdom does not read `dir`
    const user = show({ value: '2027-01-10' });
    await user.click(field());
    await press(user, [['{ArrowLeft}', '2027-01-11'], ['{ArrowRight}', '2027-01-10'], ['{ArrowRight}', '2027-01-09']]);
    document.body.style.direction = '';
  });

  it('Tab goes round: back, the title, on, and one day', async () => {
    const user = show({ value: '2027-01-10' });
    await user.click(field());
    const names = ['Previous month', 'January 2027', 'Next month', 'Sunday, 10 January 2027'];
    for (const name of [...names, names[0]]) {
      await user.tab();
      expect(document.activeElement).toHaveAccessibleName(name);
    }
    await user.tab({ shift: true });
    expect(focused()).toBe('2027-01-10');
  });

  it('the months of a year', async () => {
    const user = show({ value: '2027-01-10' });
    await user.click(field());
    await user.click(screen.getByRole('button', { name: 'January 2027' }));
    for (const [key, name] of [['{ArrowDown}', 'April 2027'], ['{ArrowRight}', 'May 2027'], ['{PageDown}', 'May 2028']] as const) {
      await user.keyboard(key);
      expect(document.activeElement).toHaveAccessibleName(name);
    }
    await user.keyboard('{Enter}');
    expect(focused()).toBe('2028-05-10');
  });
});
