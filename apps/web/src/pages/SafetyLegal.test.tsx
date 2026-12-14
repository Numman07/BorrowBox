import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SafetyPage from './SafetyPage';
import LegalPage from './LegalPage';

describe('SafetyPage', () => {
  it('renders the rules, prohibited items, safe borrowing guidance and FAQs', () => {
    render(
      <MemoryRouter>
        <SafetyPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Help & safety' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Borrowing rules' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Prohibited items' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Borrowing safely' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Frequently asked questions' })).toBeTruthy();
    expect(screen.getByText(/weapons, ammunition/i)).toBeTruthy();
  });
});

describe('LegalPage', () => {
  it('renders the Terms of Service with a draft notice', () => {
    render(
      <MemoryRouter initialEntries={['/terms']}>
        <LegalPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeTruthy();
    expect(screen.getByText(/Draft — needs owner review/i)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'What BorrowBox is' })).toBeTruthy();
  });

  it('renders the Privacy Policy with a draft notice', () => {
    render(
      <MemoryRouter initialEntries={['/privacy']}>
        <LegalPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Privacy Policy' })).toBeTruthy();
    expect(screen.getByText(/never share/i)).toBeTruthy();
  });

  it('renders the Cookie & Storage Notice', () => {
    render(
      <MemoryRouter initialEntries={['/cookies']}>
        <LegalPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Cookie & Storage Notice' })).toBeTruthy();
    expect(screen.getByText(/A session cookie that keeps you logged in/i)).toBeTruthy();
  });
});
