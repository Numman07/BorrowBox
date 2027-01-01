import type { User, UserProfile } from '../generated/prisma/client';

/** The private profile returned to the account owner (GET /users/me,
 * login/register responses). Never includes the password hash. */
export interface PrivateUserResponse {
  id: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  idVerified: boolean;
  role: string;
  status: string;
  createdAt: string;
  profile: {
    bio: string | null;
    approximateArea: string | null;
    preferredContact: string;
    timezone: string;
    avatarUrl: string | null;
  };
}

/** The public profile (GET /users/:id/public). Only the fields the
 * blueprint allows to be public (blueprint §12.6): no email, no
 * phone, no exact address, no role, no status. */
export interface PublicUserResponse {
  id: string;
  displayName: string;
  bio: string | null;
  approximateArea: string | null;
  avatarUrl: string | null;
  memberSince: string;
  /** Admin-approved identity. Only this fact is public. */
  idVerified: boolean;
}

export function avatarUrlFor(userId: string, avatarKey: string | null): string | null {
  return avatarKey === null ? null : `/api/v1/users/${userId}/avatar`;
}

export function toPrivateUser(
  user: Pick<
    User,
    'id' | 'displayName' | 'email' | 'emailVerifiedAt' | 'role' | 'status' | 'createdAt'
  >,
  profile: Pick<
    UserProfile,
    'bio' | 'approximateArea' | 'preferredContact' | 'timezone' | 'avatarKey'
  > | null,
  idVerified = false,
): PrivateUserResponse {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    idVerified,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    profile: {
      bio: profile?.bio ?? null,
      approximateArea: profile?.approximateArea ?? null,
      preferredContact: profile?.preferredContact ?? 'IN_APP',
      timezone: profile?.timezone ?? 'Asia/Dhaka',
      avatarUrl: avatarUrlFor(user.id, profile?.avatarKey ?? null),
    },
  };
}

export function toPublicUser(
  user: Pick<User, 'id' | 'displayName' | 'createdAt'>,
  profile: Pick<UserProfile, 'bio' | 'approximateArea' | 'avatarKey'> | null,
  idVerified = false,
): PublicUserResponse {
  return {
    id: user.id,
    displayName: user.displayName,
    bio: profile?.bio ?? null,
    approximateArea: profile?.approximateArea ?? null,
    avatarUrl: avatarUrlFor(user.id, profile?.avatarKey ?? null),
    memberSince: user.createdAt.toISOString(),
    idVerified,
  };
}
