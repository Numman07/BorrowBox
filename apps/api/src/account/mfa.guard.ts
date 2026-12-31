import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request';
import { MfaService } from './mfa.service';

/**
 * Administrator MFA gate (Phase 11.2, hardened in review
 * batch 1). Every privileged admin route requires a confirmed
 * credential AND a session that completed the MFA challenge.
 * An unenrolled admin may only use account/enrollment routes
 * (which do not carry this guard) until enrollment completes;
 * ordinary member access is unaffected. Lost-device recovery
 * is the documented local owner procedure in
 * docs/guides/admin-guide.md.
 */
@Injectable()
export class AdminMfaGuard implements CanActivate {
  constructor(private readonly mfa: MfaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.sessionUser;
    const session = request.session;
    if (user === undefined || session === undefined) return true;
    if (user.role !== 'ADMIN' && user.role !== 'MODERATOR') return true;
    if (session.mfaVerifiedAt != null) return true;
    if (await this.mfa.hasConfirmedCredential(user.id)) {
      throw new ForbiddenException({
        code: 'MFA_REQUIRED',
        message: 'Enter your authenticator code to continue.',
      });
    }
    throw new ForbiddenException({
      code: 'MFA_ENROLLMENT_REQUIRED',
      message: 'Set up two-factor authentication in your profile to use staff tools.',
    });
  }
}
