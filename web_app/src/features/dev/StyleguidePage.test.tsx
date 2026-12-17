import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../i18n';
import { ToastProvider } from '../../shared/ui/Toast';
import StyleguidePage from './StyleguidePage';

describe('StyleguidePage', () => {
  it('renders four panels: light/dark × RTL Arabic/LTR English', () => {
    const { container } = render(
      <ToastProvider dismissLabel="Dismiss">
        <StyleguidePage />
      </ToastProvider>,
    );
    const panels = container.querySelectorAll('section[data-theme]');
    expect(
      [...panels].map((p) => `${p.getAttribute('data-theme')}/${p.getAttribute('dir')}/${p.getAttribute('lang')}`),
    ).toEqual(['light/rtl/ar', 'dark/rtl/ar', 'light/ltr/en', 'dark/ltr/en']);
    // Arabic and English copy both rendered.
    expect(screen.getAllByText('الأزرار')).toHaveLength(2);
    expect(screen.getAllByText('Buttons')).toHaveLength(2);
  });
});
