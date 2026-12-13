import type { Gender } from '../types';

export const FEMALE_AVATARS: readonly string[] = [
  '/assets/aistudio/F00050-1523003537_dd07d6eb.jpg',
  '/assets/aistudio/F00058-3441863178_4248f59e.jpg',
  '/assets/aistudio/F00061-3441863181_58373c17.jpg',
  '/assets/aistudio/F00062-3441863182_a0ebddc9.jpg',
  '/assets/aistudio/F00072-3718799460_e3f84b2d.jpg',
  '/assets/aistudio/F00074-3718799462_489a014a.jpg',
  '/assets/aistudio/F00076-3718799464_c0457ae2.jpg',
  '/assets/aistudio/F00077-3718799465_fa6085d6.jpg',
];

export const MALE_AVATARS: readonly string[] = [
  '/assets/aistudio/M00063-2043046450_b7b93bac.jpg',
  '/assets/aistudio/M00070-2043046457_773e8b7f.jpg',
  '/assets/aistudio/M00079-3462118228_658be712.jpg',
  '/assets/aistudio/M00082-3462118231_cef730dc.jpg',
  '/assets/aistudio/M00083-3462118232_2863da79.jpg',
  '/assets/aistudio/M00084-3462118233_c3128bd7.jpg',
  '/assets/aistudio/M00085-3462118234_9c5719b7.jpg',
  '/assets/aistudio/M00086-3462118235_d21071ed.jpg',
];

/**
 * Generates a fixed deterministic avatar index (0..7) from the user's UID.
 */
export function getDeterministicAvatarIndex(uid: string): number {
  let hash = 2166136261;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 8;
}

export function getUserAvatarUrl(gender: Gender, avatarIndex: number): string {
  const safeIndex = Math.abs(Math.floor(avatarIndex)) % 8;
  return gender === 'female' ? FEMALE_AVATARS[safeIndex] : MALE_AVATARS[safeIndex];
}

/**
 * Uses the verified Google profile photo URL when enabled & valid https://,
 * falling back to the fixed gender-matched illustration.
 */
export function resolveUserPhotoUrl(profile: {
  gender: Gender;
  avatarIndex: number;
  photoUrl?: string;
}): string {
  if (profile.photoUrl && profile.photoUrl.startsWith('https://')) {
    return profile.photoUrl;
  }
  return getUserAvatarUrl(profile.gender, profile.avatarIndex);
}
