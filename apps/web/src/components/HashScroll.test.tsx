import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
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

  it('scrolls to the top on a page change and on re-tapping the same page', () => {
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo;
    function Nav(): React.ReactElement {
      const navigate = useNavigate();
      return (
        <>
          <button onClick={() => void navigate('/browse')}>Browse</button>
          <button onClick={() => void navigate('/browse?q=key')}>Filter</button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={['/safety']}>
        <HashScroll />
        <Nav />
      </MemoryRouter>,
    );
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Browse'));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    // Same page again (bottom-nav Browse while scrolled down).
    fireEvent.click(screen.getByText('Browse'));
    expect(scrollTo).toHaveBeenCalledTimes(2);
    // A filter/search change on the same page keeps its position.
    fireEvent.click(screen.getByText('Filter'));
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});
