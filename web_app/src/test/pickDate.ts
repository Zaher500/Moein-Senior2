import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect } from 'vitest';

/** Chooses a day in the calendar of a date field, a month at a time. */
export async function pickDate(label: string, day: string, at = 0) {
  fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${label}`) })[at]);
  const calendar = await screen.findByRole('dialog');
  const find = () => [...calendar.querySelectorAll<HTMLElement>(`[data-day="${day}"]`)].find((node) => !node.closest('[inert]'));
  for (let turns = 0; !find() && turns < 24; turns++) fireEvent.click(within(calendar).getByRole('button', { name: /^(Next month|الشهر التالي)$/ }));
  fireEvent.click(find()!);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
