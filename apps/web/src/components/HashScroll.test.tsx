import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HashScroll from './HashScroll';

describe('HashScroll', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('scrolls to the section named by the hash', () => {
    vi.useFakeTimers();
    const scrollIntoView = vi.fn();
    render(
      <MemoryRouter initialEntries={['/#how-it-works']}>
        <HashScroll />
        <section
          id="how-it-works"
          ref={(el) => {
            if (el) el.scrollIntoView = scrollIntoView;
          }}
        />
      </MemoryRouter>,
    );
    vi.advanceTimersByTime(0);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
  });

  it('waits for a section that renders after data loads', () => {
    vi.useFakeTimers();
    const scrollIntoView = vi.fn();
    const { rerender } = render(
      <MemoryRouter initialEntries={['/#categories']}>
        <HashScroll />
      </MemoryRouter>,
    );
    vi.advanceTimersByTime(100);
    expect(scrollIntoView).not.toHaveBeenCalled();

    rerender(
      <MemoryRouter initialEntries={['/#categories']}>
        <HashScroll />
        <nav
          id="categories"
          ref={(el) => {
            if (el) el.scrollIntoView = scrollIntoView;
          }}
        />
      </MemoryRouter>,
    );
    vi.advanceTimersByTime(300);
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('does nothing without a hash', () => {
    vi.useFakeTimers();
    const scrollIntoView = vi.fn();
    render(
      <MemoryRouter initialEntries={['/safety']}>
        <HashScroll />
        <section
          id="how-it-works"
          ref={(el) => {
            if (el) el.scrollIntoView = scrollIntoView;
          }}
        />
      </MemoryRouter>,
    );
    vi.advanceTimersByTime(2000);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
