import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SafeImage from './SafeImage';

describe('SafeImage', () => {
  it('renders the image when it loads', () => {
    render(<SafeImage src="/photo.jpg" alt="Gamepad" />);
    expect(screen.getByRole('img', { name: 'Gamepad' })).toHaveAttribute('src', '/photo.jpg');
  });

  it('shows a placeholder instead of a broken icon when loading fails', () => {
    render(<SafeImage src="/gone.jpg" alt="Gamepad" fallbackLabel="Gamepad" />);
    fireEvent.error(screen.getByRole('img', { name: 'Gamepad' }));
    const placeholder = screen.getByRole('img', { name: 'Gamepad' });
    expect(placeholder.tagName).toBe('DIV');
    expect(placeholder).toHaveTextContent('G');
  });
});
