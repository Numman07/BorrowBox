import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../database/prisma.service';
import { MailService } from '../mail/mail.service';
import type { SessionMeta } from './session.service';

/**
 * Security alert emails (failed logins, admin login, new device).
 *
 * - Best-effort: an alert failure never blocks login/registration.
 * - No password, token or secret is ever included.
 * - Anti-spam: at most one alert per type + account + IP per hour
 *   (in-memory, per process — same caveat as the rate limiter).
 * - Every sent alert is written to the tamper-evident audit log.
 */
export const FAILED_LOGIN_THRESHOLD = 5;
export const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const ALERT_COOLDOWN_MS = 60 * 60 * 1000;

export interface AlertUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

/** Coarse network part of an IP: IPv4 /24, IPv6 first 4 groups.
 * A home/mobile connection keeps roughly this prefix even when
 * the exact address changes. */
export function ipPrefix(ip: string | undefined): string {
  if (!ip) return 'unknown';
  const clean = ip.replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean)) {
    return clean.split('.').slice(0, 3).join('.') + '.0/24';
  }
  if (clean.includes(':')) {
    return clean.split(':').slice(0, 4).join(':') + '::/64';
  }
  return 'unknown';
}

/** Short human summary of a user-agent, e.g. "Chrome on Android". */
export function userAgentSummary(ua: string | undefined): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'unknown system';
  return `${browser} on ${os}`;
}

/** Hashed device fingerprint: browser/system + network prefix.
 * Only the hash is stored, never the raw values. */
export function deviceFingerprint(meta: SessionMeta): string {
  const basis = `${userAgentSummary(meta.userAgent)}|${ipPrefix(meta.ipAddress)}`;
  return createHash('sha256').update(basis).digest('hex');
}

@Injectable()
export class SecurityAlertsService {
  private readonly logger = new Logger(SecurityAlertsService.name);
  private readonly failures = new Map<string, number[]>();
  private readonly lastAlertAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private cooldownAllows(type: string, userId: string, ip: string | undefined): boolean {
    const key = `${type}:${userId}:${ip ?? 'unknown'}`;
    const last = this.lastAlertAt.get(key);
    if (last !== undefined && Date.now() - last < ALERT_COOLDOWN_MS) return false;
    this.lastAlertAt.set(key, Date.now());
    if (this.lastAlertAt.size > 10000) {
      const cutoff = Date.now() - ALERT_COOLDOWN_MS;
      for (const [k, t] of this.lastAlertAt) if (t < cutoff) this.lastAlertAt.delete(k);
    }
    return true;
  }

  private details(meta: SessionMeta): string {
    return [
      `Time: ${new Date().toISOString()} (UTC)`,
      `IP address: ${meta.ipAddress ?? 'unknown'}`,
      `Device: ${userAgentSummary(meta.userAgent)}`,
    ].join('\n');
  }

  private async send(
    type: string,
    user: AlertUser,
    subject: string,
    intro: string,
    meta: SessionMeta,
  ): Promise<void> {
    if (!this.cooldownAllows(type, user.id, meta.ipAddress)) return;
    try {
      await this.mail.sendEmail({
        to: user.email,
        subject,
        text: `Hello ${user.displayName},\n\n${intro}\n\n${this.details(meta)}\n\nIf this was not you, change your password now and contact BorrowBox support.\n\nBorrowBox`,
      });
      await this.prisma.$transaction(async (tx) => {
        await this.audit.append(tx, {
          actorId: user.id,
          action: `SECURITY_ALERT_${type}`,
          targetType: 'USER',
          targetId: user.id,
          metadata: {
            ipAddress: meta.ipAddress ?? null,
            device: userAgentSummary(meta.userAgent),
          },
        });
      });
    } catch {
      // Best-effort: never fail login, never log the address.
      this.logger.error(`Failed to send security alert (${type}).`);
    }
  }

  /** Count a wrong-password attempt; alert the owner at the
   * threshold. Unknown emails never reach here (no owner). */
  async recordFailedLogin(user: AlertUser, meta: SessionMeta): Promise<void> {
    const key = `${user.id}:${meta.ipAddress ?? 'unknown'}`;
    const now = Date.now();
    const recent = (this.failures.get(key) ?? []).filter((t) => now - t < FAILED_LOGIN_WINDOW_MS);
    recent.push(now);
    if (recent.length < FAILED_LOGIN_THRESHOLD) {
      this.failures.set(key, recent);
      return;
    }
    this.failures.delete(key);
    await this.send(
      'FAILED_LOGINS',
      user,
      'BorrowBox security alert: repeated failed logins',
      `Someone tried to log in to your BorrowBox account with a wrong password ${FAILED_LOGIN_THRESHOLD} times in 15 minutes. Further attempts from that address are temporarily blocked.`,
      meta,
    );
  }

  /** Successful login: reset the failure counter, remember the
   * device, and alert on a new device and/or an admin login. */
  async recordSuccessfulLogin(user: AlertUser, meta: SessionMeta): Promise<void> {
    this.failures.delete(`${user.id}:${meta.ipAddress ?? 'unknown'}`);
    let isNewDevice = false;
    try {
      const fingerprintHash = deviceFingerprint(meta);
      const known = await this.prisma.knownDevice.findUnique({
        where: { userId_fingerprintHash: { userId: user.id, fingerprintHash } },
      });
      if (known !== null) {
        await this.prisma.knownDevice.update({
          where: { id: known.id },
          data: { lastSeenAt: new Date() },
        });
      } else {
        const count = await this.prisma.knownDevice.count({ where: { userId: user.id } });
        await this.prisma.knownDevice.create({
          data: {
            userId: user.id,
            fingerprintHash,
            deviceSummary: userAgentSummary(meta.userAgent),
            ipPrefix: ipPrefix(meta.ipAddress),
          },
        });
        // The very first device (incl. existing users' first
        // login after this feature ships) is remembered silently.
        isNewDevice = count > 0;
      }
    } catch {
      this.logger.error('Failed to record known device.');
    }

    if (user.role === 'ADMIN') {
      await this.send(
        'ADMIN_LOGIN',
        user,
        'BorrowBox security alert: admin account login',
        `Your BorrowBox admin account was just logged in${isNewDevice ? ' from a new device' : ''}.`,
        meta,
      );
    } else if (isNewDevice) {
      await this.send(
        'NEW_DEVICE_LOGIN',
        user,
        'BorrowBox security alert: new device login',
        'Your BorrowBox account was just logged in from a device we have not seen before.',
        meta,
      );
    }
  }

  /** Registration: remember the first device, no alert. */
  async recordRegistration(user: AlertUser, meta: SessionMeta): Promise<void> {
    try {
      await this.prisma.knownDevice.create({
        data: {
          userId: user.id,
          fingerprintHash: deviceFingerprint(meta),
          deviceSummary: userAgentSummary(meta.userAgent),
          ipPrefix: ipPrefix(meta.ipAddress),
        },
      });
    } catch {
      this.logger.error('Failed to record known device.');
    }
  }
}
