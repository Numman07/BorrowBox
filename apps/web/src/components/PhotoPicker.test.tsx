import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PhotoPicker from './PhotoPicker';
import { validatePhotoFiles } from '../lib/photo-validation';

function photo(name: string, type = 'image/png', size = 1000): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('validatePhotoFiles', () => {
  it('accepts a normal photo', () => {
    const { accepted, error } = validatePhotoFiles([photo('a.png')], 0, 8);
    expect(accepted).toHaveLength(1);
    expect(error).toBeNull();
  });

  it('rejects a non-photo file with plain words', () => {
    const { accepted, error } = validatePhotoFiles([photo('doc.pdf', 'application/pdf')], 0, 8);
    expect(accepted).toHaveLength(0);
    expect(error).toContain('not a photo we can use');
  });

  it('rejects a photo over 5 MB', () => {
    const { accepted, error } = validatePhotoFiles(
      [photo('big.jpg', 'image/jpeg', 6 * 1024 * 1024)],
      0,
      8,
    );
    expect(accepted).toHaveLength(0);
    expect(error).toContain('too big');
  });

  it('enforces the photo limit including saved photos', () => {
    const { accepted, error } = validatePhotoFiles([photo('a.png'), photo('b.png')], 7, 8);
    expect(accepted).toHaveLength(1);
    expect(error).toContain('up to 8 photos');
  });
});

describe('PhotoPicker', () => {
  it('shows the tap area, count and main-photo thumbnail with remove', () => {
    const onChange = vi.fn();
    render(<PhotoPicker id="test-photos" files={[photo('drill.png')]} onChange={onChange} />);
    expect(
      screen.getByText('Tap to choose from your phone, or drag photos here'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 of 8 photos')).toBeInTheDocument();
    expect(screen.getByText('Main photo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo drill.png' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
