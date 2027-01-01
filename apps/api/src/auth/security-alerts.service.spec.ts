import {
  SecurityAlertsService,
  deviceFingerprint,
  ipPrefix,
  userAgentSummary,
  FAILED_LOGIN_THRESHOLD,
} from './security-alerts.service';

const user = { id: 'u1', email: 'a@example.com', displayName: 'A', role: 'USER' };
const admin = { ...user, id: 'admin1', role: 'ADMIN' };
const meta = {
  ipAddress: '103.10.20.30',
  userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36',
};

function makeService() {
  const sent: { to: string; subject: string; text: string }[] = [];
  const devices: { id: string; userId: string; fingerprintHash: string }[] = [];
  const prisma = {
    knownDevice: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { userId_fingerprintHash: { userId: string; fingerprintHash: string } };
        }) =>
          Promise.resolve(
            devices.find(
              (d) =>
                d.userId === where.userId_fingerprintHash.userId &&
                d.fingerprintHash === where.userId_fingerprintHash.fingerprintHash,
            ) ?? null,
          ),
      ),
      count: jest.fn(async ({ where }: { where: { userId: string } }) =>
        Promise.resolve(devices.filter((d) => d.userId === where.userId).length),
      ),
      create: jest.fn(({ data }: { data: { userId: string; fingerprintHash: string } }) => {
        const row = { id: `d${devices.length + 1}`, ...data };
        devices.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(() => Promise.resolve({})),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<void>) => fn({})),
  };
  const mail = {
    sendEmail: jest.fn((input: { to: string; subject: string; text: string }) => {
      sent.push(input);
      return Promise.resolve();
    }),
  };
  const audit = { append: jest.fn(() => Promise.resolve(undefined)) };
  const service = new SecurityAlertsService(prisma as never, mail as never, audit as never);
  return { service, sent, audit, devices };
}

describe('security alerts', () => {
  it('alerts the owner only at the failed-login threshold, with cooldown', async () => {
    const { service, sent, audit } = makeService();
    for (let i = 0; i < FAILED_LOGIN_THRESHOLD - 1; i++) {
      await service.recordFailedLogin(user, meta);
    }
    expect(sent).toHaveLength(0);
    await service.recordFailedLogin(user, meta);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('failed logins');
    expect(sent[0].text).toContain('103.10.20.30');
    expect(sent[0].text).toContain('Chrome on Android');
    expect(audit.append).toHaveBeenCalledTimes(1);
    // Another full round inside the cooldown hour: no second email.
    for (let i = 0; i < FAILED_LOGIN_THRESHOLD; i++) {
      await service.recordFailedLogin(user, meta);
    }
    expect(sent).toHaveLength(1);
  });

  it('successful login resets the failure counter', async () => {
    const { service, sent } = makeService();
    for (let i = 0; i < FAILED_LOGIN_THRESHOLD - 1; i++) {
      await service.recordFailedLogin(user, meta);
    }
    await service.recordSuccessfulLogin(user, meta);
    await service.recordFailedLogin(user, meta);
    expect(sent).toHaveLength(0);
  });

  it('first device is silent, a new device alerts once', async () => {
    const { service, sent } = makeService();
    await service.recordSuccessfulLogin(user, meta);
    expect(sent).toHaveLength(0);
    await service.recordSuccessfulLogin(user, meta);
    expect(sent).toHaveLength(0);
    const other = {
      ipAddress: '45.60.70.80',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Firefox/121.0',
    };
    await service.recordSuccessfulLogin(user, other);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('new device');
    await service.recordSuccessfulLogin(user, other);
    expect(sent).toHaveLength(1);
  });

  it('admin login alerts (cooldown applies)', async () => {
    const { service, sent } = makeService();
    await service.recordSuccessfulLogin(admin, meta);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('admin account login');
    await service.recordSuccessfulLogin(admin, meta);
    expect(sent).toHaveLength(1);
  });

  it('fingerprint helpers are coarse and stable', () => {
    expect(ipPrefix('103.10.20.30')).toBe('103.10.20.0/24');
    expect(ipPrefix('::ffff:103.10.20.30')).toBe('103.10.20.0/24');
    expect(ipPrefix(undefined)).toBe('unknown');
    expect(userAgentSummary(meta.userAgent)).toBe('Chrome on Android');
    expect(deviceFingerprint(meta)).toBe(deviceFingerprint({ ...meta, ipAddress: '103.10.20.99' }));
    expect(deviceFingerprint(meta)).not.toBe(
      deviceFingerprint({ ...meta, ipAddress: '103.10.21.30' }),
    );
  });
});
