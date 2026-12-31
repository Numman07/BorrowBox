import type { Session } from '../generated/prisma/client';
import type { Request } from 'express';
import type { SessionUser } from './session.service';

/** An Express request after the session guard ran. */
export interface AuthenticatedRequest extends Request {
  /** The validated session row (only when authenticated). */
  session?: Session;
  /** The session's user (only when authenticated). */
  sessionUser?: SessionUser;
  /** Request ID (set by the request-id middleware). */
  requestId?: string;
}
