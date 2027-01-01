/**
 * Fast-feedback photo checks for the picker. The server still
 * checks every file again on upload.
 */

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export function validatePhotoFiles(
  incoming: File[],
  alreadyChosen: number,
  maxPhotos: number,
): { accepted: File[]; error: string | null } {
  const accepted: File[] = [];
  let error: string | null = null;
  for (const file of incoming) {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      error = `"${file.name}" is not a photo we can use. Please choose a JPEG, PNG or WebP photo.`;
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      error = `"${file.name}" is too big (over 5 MB). Please choose a smaller photo.`;
      continue;
    }
    if (alreadyChosen + accepted.length >= maxPhotos) {
      error = `You can add up to ${maxPhotos} photos. Remove one first if you want to change it.`;
      continue;
    }
    accepted.push(file);
  }
  return { accepted, error };
}
