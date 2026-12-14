import { ApiProperty } from '@nestjs/swagger';

/** The owner's own profile fields (never public). */
export class ProfileResponseDto {
  @ApiProperty({ type: String, nullable: true })
  bio!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Approximate area only — never an exact address.',
  })
  approximateArea!: string | null;

  @ApiProperty({ enum: ['IN_APP', 'EMAIL', 'PHONE'] })
  preferredContact!: string;

  @ApiProperty({ example: 'Asia/Dhaka' })
  timezone!: string;

  @ApiProperty({ type: String, nullable: true, example: '/api/v1/users/<id>/avatar' })
  avatarUrl!: string | null;
}

/**
 * The private profile returned to the account owner
 * (GET /users/me, login/register/refresh). Never includes the
 * password hash.
 */
export class PrivateUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ format: 'email' })
  email!: string;

  @ApiProperty()
  emailVerified!: boolean;

  @ApiProperty({ enum: ['USER', 'MODERATOR', 'ADMIN'] })
  role!: string;

  @ApiProperty({ enum: ['ACTIVE', 'LIMITED', 'SUSPENDED', 'DELETION_PENDING'] })
  status!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: ProfileResponseDto })
  profile!: ProfileResponseDto;
}

/** Login/register/refresh/password-change envelope. */
export class AuthUserResponseDto {
  @ApiProperty({ type: PrivateUserResponseDto })
  user!: PrivateUserResponseDto;
}

/**
 * The public profile (GET /users/:id/public). Only the fields
 * the blueprint allows to be public: no email, no phone, no
 * exact address, no role, no status.
 */
export class PublicUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ type: String, nullable: true })
  bio!: string | null;

  @ApiProperty({ type: String, nullable: true })
  approximateArea!: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ format: 'date-time' })
  memberSince!: string;
}

/** Avatar upload result. */
export class AvatarResponseDto {
  @ApiProperty({ example: '/api/v1/users/<id>/avatar' })
  avatarUrl!: string;
}

/** Result of blocking or unblocking a member. */
export class BlockStateResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ example: true })
  blocked!: boolean;
}

export class BlockedUserDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ format: 'date-time' })
  blockedAt!: string;
}

export class BlockedUsersResponseDto {
  @ApiProperty({ type: [BlockedUserDto] })
  items!: BlockedUserDto[];
}
