import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuditService } from '../common/audit.service';

/** Typed allowlist of platform settings (Phase 11.3). Only
 * these keys exist; values are validated per key; the public
 * response contains only public fields. No secrets, ever. */
export const SETTING_DEFINITIONS = {
  site_display_name: { label: 'Site display name', maxLength: 60, defaultValue: 'BorrowBox' },
  support_email: { label: 'Support email', maxLength: 254, defaultValue: '' },
  support_info: { label: 'Support information', maxLength: 1000, defaultValue: '' },
  announcement: { label: 'Announcement', maxLength: 500, defaultValue: '' },
  prohibited_items_policy: {
    label: 'Prohibited items policy',
    maxLength: 4000,
    defaultValue:
      'Do not list weapons, illegal drugs, stolen goods, hazardous chemicals, or anything it is illegal to lend. Listings that break this policy are removed.',
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;

export interface SettingView {
  key: string;
  label: string;
  value: string;
  version: number;
  updatedAt: string | null;
  updatedById: string | null;
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private definition(key: string): (typeof SETTING_DEFINITIONS)[SettingKey] {
    const definition = Object.hasOwn(SETTING_DEFINITIONS, key)
      ? SETTING_DEFINITIONS[key as SettingKey]
      : undefined;
    if (definition === undefined) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Unknown setting.' });
    }
    return definition;
  }

  private validate(key: string, value: string): void {
    const definition = this.definition(key);
    if (value.length > definition.maxLength) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: `${definition.label} must be at most ${definition.maxLength} characters.`,
        details: [{ field: 'value', message: `At most ${definition.maxLength} characters.` }],
      });
    }
    if (key === 'site_display_name' && value.trim() === '') {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Site display name must not be empty.',
        details: [{ field: 'value', message: 'Must not be empty.' }],
      });
    }
    if (key === 'support_email' && value !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Support email must be a valid email address.',
        details: [{ field: 'value', message: 'Must be a valid email address.' }],
      });
    }
  }

  async list(): Promise<SettingView[]> {
    const rows = await this.prisma.platformSetting.findMany();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return Object.entries(SETTING_DEFINITIONS).map(([key, definition]) => {
      const row = byKey.get(key);
      return {
        key,
        label: definition.label,
        value: row?.value ?? definition.defaultValue,
        version: row?.version ?? 0,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedById: row?.updatedById ?? null,
      };
    });
  }

  /** Public fields only, safe for guests. */
  async publicSettings(): Promise<Record<string, string>> {
    const settings = await this.list();
    return Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
  }

  async update(
    adminId: string,
    key: string,
    value: string,
    expectedVersion: number,
    reason: string,
  ): Promise<SettingView> {
    this.validate(key, value);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.platformSetting.findUnique({ where: { key } });
      const currentVersion = existing?.version ?? 0;
      if (currentVersion !== expectedVersion) {
        throw new ConflictException({
          code: 'SETTING_VERSION_CONFLICT',
          message: 'This setting was changed by someone else. Reload and try again.',
        });
      }
      const nextVersion = currentVersion + 1;
      let row;
      if (existing === null) {
        try {
          row = await tx.platformSetting.create({
            data: { key, value, version: nextVersion, updatedById: adminId },
          });
        } catch {
          throw new ConflictException({
            code: 'SETTING_VERSION_CONFLICT',
            message: 'This setting was changed by someone else. Reload and try again.',
          });
        }
      } else {
        // Conditional on the version we read: a competing edit
        // wins, this one conflicts without a history entry.
        const claimed = await tx.platformSetting.updateMany({
          where: { key, version: expectedVersion },
          data: { value, version: nextVersion, updatedById: adminId },
        });
        if (claimed.count !== 1) {
          throw new ConflictException({
            code: 'SETTING_VERSION_CONFLICT',
            message: 'This setting was changed by someone else. Reload and try again.',
          });
        }
        row = await tx.platformSetting.findUniqueOrThrow({ where: { key } });
      }
      await tx.platformSettingHistory.create({
        data: { key, value, version: nextVersion, changedById: adminId, reason },
      });
      await this.audit.append(tx, {
        actorId: adminId,
        action: 'PLATFORM_SETTING_UPDATED',
        targetType: 'USER',
        targetId: adminId,
        metadata: { key, version: nextVersion, reason },
      });
      return {
        key,
        label: this.definition(key).label,
        value: row.value,
        version: row.version,
        updatedAt: row.updatedAt.toISOString(),
        updatedById: row.updatedById,
      };
    });
  }

  async history(key: string): Promise<
    Array<{
      version: number;
      value: string;
      changedById: string | null;
      reason: string;
      createdAt: string;
    }>
  > {
    this.definition(key);
    const rows = await this.prisma.platformSettingHistory.findMany({
      where: { key },
      orderBy: { version: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      version: row.version,
      value: row.value,
      changedById: row.changedById,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async restore(
    adminId: string,
    key: string,
    version: number,
    reason: string,
  ): Promise<SettingView> {
    this.definition(key);
    const historical = await this.prisma.platformSettingHistory.findFirst({
      where: { key, version },
    });
    if (historical === null) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'That setting version does not exist.',
      });
    }
    const current = await this.prisma.platformSetting.findUnique({ where: { key } });
    return this.update(adminId, key, historical.value, current?.version ?? 0, reason);
  }
}
