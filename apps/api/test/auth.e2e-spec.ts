import {
  cleanupTestUsers,
  createAuthTestApp,
  extractToken,
  loginClient,
  registerClient,
  testEmail,
  TestClient,
  type AuthTestApp,
} from './auth-test-utils';

/**
 * Authentication end-to-end tests (blueprint §5.1, §11.2, §12.1).
 *
 * Boots the real Nest application against the development database
 * with the in-memory mail provider, so verification and reset
 * tokens are read from captured emails. Test users use the
 * `auth-e2e-` email prefix and are deleted after each test.
 */
describe('Authentication', () => {
  let ctx: AuthTestApp;
  const password = 'TestPassword123!';

  beforeAll(async () => {
    ctx = await createAuthTestApp();
  });

  afterAll(async () => {
    await cleanupTestUsers(ctx.prisma);
    await ctx.app.close();
  });

  beforeEach(async () => {
    ctx.rateLimits.clear();
    ctx.mail.clear();
    await cleanupTestUsers(ctx.prisma);
  });

  describe('POST /auth/register', () => {
    it('registers a user, sets session + CSRF cookies and sends a verification email', async () => {
      const email = testEmail();
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/register', {
        displayName: 'Ayesha Test',
        email,
        password,
        acceptTerms: true,
      });
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({
        displayName: 'Ayesha Test',
        email,
        emailVerified: false,
        role: 'USER',
        status: 'ACTIVE',
      });
      expect(res.body.user?.id).toBeDefined();
      expect(res.body.user?.passwordHash).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      expect(client.hasSession()).toBe(true);
      expect(client.csrfToken()).toBeDefined();

      const setCookie = res.headers['set-cookie'] as unknown as string[];
      const sessionCookie = setCookie.find((c) => c.startsWith('borrowbox_session='));
      const csrfCookie = setCookie.find((c) => c.startsWith('borrowbox_csrf='));
      expect(sessionCookie).toContain('HttpOnly');
      expect(sessionCookie).toContain('SameSite=Lax');
      expect(csrfCookie).not.toContain('HttpOnly');

      expect(ctx.mail.verificationEmails).toHaveLength(1);
      expect(ctx.mail.verificationEmails[0].to).toBe(email);
      const token = extractToken(ctx.mail.verificationEmails[0].verifyUrl);
      expect(token).toMatch(/^[0-9a-f]{64}$/);
    });

    it('rejects a duplicate email with a generic 409 that does not reveal the account', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/register', {
        displayName: 'Second Try',
        email,
        password,
        acceptTerms: true,
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('REGISTRATION_FAILED');
      expect(res.body.message).not.toMatch(/already exists/i);
    });

    it('concurrent registrations with one email: one 201, one 409, one account', async () => {
      const email = testEmail();
      const attempt = async (): Promise<{ status: number; code?: string }> => {
        const client = new TestClient(ctx.server);
        await client.get('/api/v1/health/live');
        const res = await client.post('/api/v1/auth/register', {
          displayName: 'Race Try',
          email,
          password,
          acceptTerms: true,
        });
        return { status: res.status, code: (res.body as { code?: string }).code };
      };
      const results = await Promise.all([attempt(), attempt()]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)?.code).toBe('REGISTRATION_FAILED');
      expect(await ctx.prisma.user.count({ where: { email } })).toBe(1);
    });

    it('rejects a short password with field-level details', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/register', {
        displayName: 'Short Pass',
        email: testEmail(),
        password: 'short7!',
        acceptTerms: true,
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'password' })]),
      );
    });

    it('rejects a password longer than 72 UTF-8 bytes, and accepts exactly 72 bytes of Bangla', async () => {
      // Correction (review C): bcrypt silently truncates its
      // input at 72 bytes, so a longer password would collide
      // with its first 72 bytes. The limit counts bytes, not
      // characters: a Bangla letter is 3 bytes.
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const tooLong = await client.post('/api/v1/auth/register', {
        displayName: 'Long Pass',
        email: testEmail(),
        password: 'a'.repeat(73),
        acceptTerms: true,
      });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe('VALIDATION_ERROR');
      expect(tooLong.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'password' })]),
      );
      const banglaTooLong = await client.post('/api/v1/auth/register', {
        displayName: 'Bangla Long',
        email: testEmail(),
        password: 'অ'.repeat(25),
        acceptTerms: true,
      });
      expect(banglaTooLong.status).toBe(400);
      // Exactly 72 bytes and strong (21 Bangla characters are 63
      // bytes, plus 9 ASCII characters): accepted, and the
      // password logs in afterwards.
      const banglaEmail = testEmail();
      const banglaPassword = `${'অ'.repeat(21)}Aa1!xxxxx`;
      const banglaClient = await registerClient(ctx.server, banglaEmail, banglaPassword);
      expect((await banglaClient.get('/api/v1/users/me')).status).toBe(200);
      const login = new TestClient(ctx.server);
      await login.get('/api/v1/health/live');
      expect(
        (await login.post('/api/v1/auth/login', { email: banglaEmail, password: banglaPassword }))
          .status,
      ).toBe(200);
    });

    it('rejects registration without terms acceptance', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/register', {
        displayName: 'No Terms',
        email: testEmail(),
        password,
        acceptTerms: false,
      });
      expect(res.status).toBe(400);
      expect(res.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'acceptTerms' })]),
      );
    });

    it('rejects an invalid email and a one-character display name', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const badEmail = await client.post('/api/v1/auth/register', {
        displayName: 'Bad Email',
        email: 'not-an-email',
        password,
        acceptTerms: true,
      });
      expect(badEmail.status).toBe(400);
      expect(badEmail.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'email' })]),
      );
      const shortName = await client.post('/api/v1/auth/register', {
        displayName: 'A',
        email: testEmail(),
        password,
        acceptTerms: true,
      });
      expect(shortName.status).toBe(400);
      expect(shortName.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'displayName' })]),
      );
    });

    it('rejects unexpected properties such as role (no mass assignment)', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/register', {
        displayName: 'Sneaky Admin',
        email: testEmail(),
        password,
        acceptTerms: true,
        role: 'ADMIN',
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /auth/login', () => {
    it('logs in with the registered credentials', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      // registerClient verifies test accounts for lending flows;
      // this spec asserts the fresh-account state, so undo it.
      await ctx.prisma.user.update({ where: { email }, data: { emailVerifiedAt: null } });
      const client = await loginClient(ctx.server, email);
      expect(client.hasSession()).toBe(true);
      const me = await client.get('/api/v1/users/me');
      expect(me.status).toBe(200);
      expect(me.body.email).toBe(email);
      expect(me.body.emailVerified).toBe(false);
    });

    it('returns the same generic 401 for a wrong password and an unknown email', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      const wrongPassword = new TestClient(ctx.server);
      await wrongPassword.get('/api/v1/health/live');
      const wrong = await wrongPassword.post('/api/v1/auth/login', {
        email,
        password: 'WrongPassword123456',
      });
      expect(wrong.status).toBe(401);
      expect(wrong.body).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
      const unknown = new TestClient(ctx.server);
      await unknown.get('/api/v1/health/live');
      const unknownRes = await unknown.post('/api/v1/auth/login', {
        email: testEmail(),
        password,
      });
      expect(unknownRes.status).toBe(401);
      // The two replies are identical except for the per-request ID.
      const { requestId: _wrongRequestId, ...wrongRest } = wrong.body;
      const { requestId: _unknownRequestId, ...unknownRest } = unknownRes.body;
      expect(unknownRest).toEqual(wrongRest);
    });

    it('rejects a suspended account with the same generic 401', async () => {
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      await ctx.prisma.user.update({ where: { email }, data: { status: 'SUSPENDED' } });
      // The existing session is dead too.
      expect((await client.get('/api/v1/users/me')).status).toBe(401);
      const login = new TestClient(ctx.server);
      await login.get('/api/v1/health/live');
      const res = await login.post('/api/v1/auth/login', { email, password });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('rate-limits repeated failed logins with 429 and Retry-After', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      for (let i = 0; i < 5; i++) {
        const res = await client.post('/api/v1/auth/login', {
          email,
          password: 'WrongPassword123456',
        });
        expect(res.status).toBe(401);
      }
      const limited = await client.post('/api/v1/auth/login', {
        email,
        password: 'WrongPassword123456',
      });
      expect(limited.status).toBe(429);
      expect(limited.body.code).toBe('RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    });
  });

  describe('POST /auth/logout and POST /auth/refresh', () => {
    it('logs out, revokes the session and clears the cookies', async () => {
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      const user = await ctx.prisma.user.findUnique({ where: { email } });
      const res = await client.post('/api/v1/auth/logout', {});
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Logged out.');
      expect(client.hasSession()).toBe(false);
      expect((await client.get('/api/v1/users/me')).status).toBe(401);
      const sessions = await ctx.prisma.session.findMany({ where: { userId: user?.id } });
      expect(sessions.length).toBeGreaterThan(0);
      expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);
    });

    it('rotates the session: the old token dies and the new one works', async () => {
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      const oldCookies = client.cookieHeader();
      const res = await client.post('/api/v1/auth/refresh', {});
      expect(res.status).toBe(200);
      expect(res.body.user?.email).toBe(email);
      expect(client.cookieHeader()).not.toBe(oldCookies);

      const oldClient = new TestClient(ctx.server);
      for (const pair of oldCookies.split('; ')) {
        const eq = pair.indexOf('=');
        oldClient.setCookie(pair.slice(0, eq), pair.slice(eq + 1));
      }
      expect((await oldClient.get('/api/v1/users/me')).status).toBe(401);
      expect((await client.get('/api/v1/users/me')).status).toBe(200);
    });

    it('rejects refresh without a session', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post('/api/v1/auth/refresh', {});
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
    });

    it('two concurrent refreshes of one session: exactly one succeeds', async () => {
      // Correction (review C): rotation claims the old session
      // atomically, so a replayed refresh cannot mint a second
      // live session from the same old token.
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      const cookies = client.cookieHeader();
      const twin = new TestClient(ctx.server);
      for (const pair of cookies.split('; ')) {
        const eq = pair.indexOf('=');
        twin.setCookie(pair.slice(0, eq), pair.slice(eq + 1));
      }
      const results = await Promise.allSettled([
        client.post('/api/v1/auth/refresh', {}),
        twin.post('/api/v1/auth/refresh', {}),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 401]);
      // Exactly one of the two clients holds a working session.
      const firstWorks = (await client.get('/api/v1/users/me')).status === 200;
      const twinWorks = (await twin.get('/api/v1/users/me')).status === 200;
      expect(firstWorks !== twinWorks).toBe(true);
    });
  });

  describe('POST /auth/forgot-password and POST /auth/reset-password', () => {
    it('sends a reset email for a known address and a generic reply for an unknown one', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const known = await client.post('/api/v1/auth/forgot-password', { email });
      expect(known.status).toBe(200);
      expect(known.body.message).toBe(
        'If an account exists for this email, a password reset link has been sent.',
      );
      expect(ctx.mail.passwordResetEmails).toHaveLength(1);
      expect(ctx.mail.passwordResetEmails[0].to).toBe(email);

      const unknown = await client.post('/api/v1/auth/forgot-password', {
        email: testEmail(),
      });
      expect(unknown.status).toBe(200);
      expect(unknown.body).toEqual(known.body);
      expect(ctx.mail.passwordResetEmails).toHaveLength(1);
    });

    it('resets the password with a valid token, revokes sessions and rejects reuse', async () => {
      const email = testEmail();
      const firstClient = await registerClient(ctx.server, email);
      const secondClient = await loginClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      await client.post('/api/v1/auth/forgot-password', { email });
      const token = extractToken(ctx.mail.passwordResetEmails[0].resetUrl);

      const res = await client.post('/api/v1/auth/reset-password', {
        token,
        newPassword: 'BrandNewPassword123!',
      });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(
        'Your password has been reset. Please log in with your new password.',
      );

      // Both old sessions are dead.
      expect((await firstClient.get('/api/v1/users/me')).status).toBe(401);
      expect((await secondClient.get('/api/v1/users/me')).status).toBe(401);
      // The new password works, the old one does not.
      await loginClient(ctx.server, email, 'BrandNewPassword123!');
      const oldLogin = new TestClient(ctx.server);
      await oldLogin.get('/api/v1/health/live');
      expect((await oldLogin.post('/api/v1/auth/login', { email, password })).status).toBe(401);

      // The token is single-use.
      const reuse = await client.post('/api/v1/auth/reset-password', {
        token,
        newPassword: 'AnotherPassword1234!',
      });
      expect(reuse.status).toBe(400);
      expect(reuse.body.code).toBe('INVALID_TOKEN');
    });

    it('two concurrent uses of one reset token: exactly one resets the password', async () => {
      // Correction (review C): the token is claimed atomically
      // inside the transaction, so a replayed token cannot reset
      // the password twice.
      const email = testEmail();
      await registerClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      await client.post('/api/v1/auth/forgot-password', { email });
      const token = extractToken(ctx.mail.passwordResetEmails[0].resetUrl);
      const results = await Promise.allSettled([
        client.post('/api/v1/auth/reset-password', {
          token,
          newPassword: 'FirstResetPass123!',
        }),
        client.post('/api/v1/auth/reset-password', {
          token,
          newPassword: 'SecondResetPass12!',
        }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 400]);
      // Exactly one of the two passwords works.
      const firstLogin = new TestClient(ctx.server);
      await firstLogin.get('/api/v1/health/live');
      const firstWorks =
        (
          await firstLogin.post('/api/v1/auth/login', {
            email,
            password: 'FirstResetPass123!',
          })
        ).status === 200;
      const secondLogin = new TestClient(ctx.server);
      await secondLogin.get('/api/v1/health/live');
      const secondWorks =
        (
          await secondLogin.post('/api/v1/auth/login', {
            email,
            password: 'SecondResetPass12!',
          })
        ).status === 200;
      expect(firstWorks !== secondWorks).toBe(true);
    });

    it('rejects an unknown token and an expired token', async () => {
      const email = testEmail();
      await registerClient(ctx.server, email);
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const unknown = await client.post('/api/v1/auth/reset-password', {
        token: '0'.repeat(64),
        newPassword: 'BrandNewPassword123!',
      });
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe('INVALID_TOKEN');

      await client.post('/api/v1/auth/forgot-password', { email });
      const token = extractToken(ctx.mail.passwordResetEmails[0].resetUrl);
      const user = await ctx.prisma.user.findUnique({ where: { email } });
      await ctx.prisma.passwordResetToken.updateMany({
        where: { userId: user?.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expired = await client.post('/api/v1/auth/reset-password', {
        token,
        newPassword: 'BrandNewPassword123!',
      });
      expect(expired.status).toBe(400);
      expect(expired.body.code).toBe('INVALID_TOKEN');
    });
  });

  describe('POST /auth/verify-email and POST /auth/resend-verification', () => {
    it('verifies the email and rejects reuse, unknown and expired tokens', async () => {
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      const token = extractToken(ctx.mail.verificationEmails[0].verifyUrl);
      const res = await client.post('/api/v1/auth/verify-email', { token });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Your email has been verified.');
      const me = await client.get('/api/v1/users/me');
      expect(me.body.emailVerified).toBe(true);

      const reuse = await client.post('/api/v1/auth/verify-email', { token });
      expect(reuse.status).toBe(400);
      expect(reuse.body.code).toBe('INVALID_TOKEN');

      const unknown = await client.post('/api/v1/auth/verify-email', {
        token: 'f'.repeat(64),
      });
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe('INVALID_TOKEN');

      // A second user whose token is expired.
      const email2 = testEmail();
      const client2 = await registerClient(ctx.server, email2);
      const token2 = extractToken(ctx.mail.verificationEmails[1].verifyUrl);
      const user2 = await ctx.prisma.user.findUnique({ where: { email: email2 } });
      await ctx.prisma.emailVerificationToken.updateMany({
        where: { userId: user2?.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const expired = await client2.post('/api/v1/auth/verify-email', { token: token2 });
      expect(expired.status).toBe(400);
      expect(expired.body.code).toBe('INVALID_TOKEN');
    });

    it('two concurrent uses of one verification token: exactly one verifies', async () => {
      // Correction (review C): the token is claimed atomically
      // inside the transaction.
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      const token = extractToken(ctx.mail.verificationEmails[0].verifyUrl);
      const other = new TestClient(ctx.server);
      await other.get('/api/v1/health/live');
      const results = await Promise.allSettled([
        client.post('/api/v1/auth/verify-email', { token }),
        other.post('/api/v1/auth/verify-email', { token }),
      ]);
      const statuses = results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : 'rejected',
      );
      expect(statuses.sort()).toEqual([200, 400]);
      const user = await ctx.prisma.user.findUnique({ where: { email } });
      expect(user?.emailVerifiedAt).not.toBeNull();
    });

    it('resends a verification email, invalidates the old token, and reports already-verified', async () => {
      const email = testEmail();
      const client = await registerClient(ctx.server, email);
      await ctx.prisma.user.update({ where: { email }, data: { emailVerifiedAt: null } });
      const oldToken = extractToken(ctx.mail.verificationEmails[0].verifyUrl);
      const res = await client.post('/api/v1/auth/resend-verification', {});
      expect(res.status).toBe(200);
      expect(res.body.message).toBe('A new verification email has been sent.');
      expect(ctx.mail.verificationEmails).toHaveLength(2);
      const newToken = extractToken(ctx.mail.verificationEmails[1].verifyUrl);
      expect(newToken).not.toBe(oldToken);

      // The old token was invalidated when the new one was created.
      const stale = await client.post('/api/v1/auth/verify-email', { token: oldToken });
      expect(stale.status).toBe(400);
      expect(stale.body.code).toBe('INVALID_TOKEN');

      // The new token works; afterwards resend reports already-verified.
      expect((await client.post('/api/v1/auth/verify-email', { token: newToken })).status).toBe(
        200,
      );
      const again = await client.post('/api/v1/auth/resend-verification', {});
      expect(again.status).toBe(200);
      expect(again.body.message).toBe('Your email is already verified.');
      expect(ctx.mail.verificationEmails).toHaveLength(2);
    });
  });

  describe('CSRF protection', () => {
    it('rejects a mutation with no CSRF header', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post(
        '/api/v1/auth/register',
        { displayName: 'No CSRF', email: testEmail(), password, acceptTerms: true },
        { csrf: false },
      );
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_TOKEN_INVALID');
    });

    it('rejects a mutation with a wrong CSRF header token', async () => {
      const client = new TestClient(ctx.server);
      await client.get('/api/v1/health/live');
      const res = await client.post(
        '/api/v1/auth/register',
        { displayName: 'Bad CSRF', email: testEmail(), password, acceptTerms: true },
        { csrfValue: '0'.repeat(64) },
      );
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_TOKEN_INVALID');
    });

    it('rejects a mutation that mixes one user session with another user CSRF token', async () => {
      const emailA = testEmail();
      const clientA = await registerClient(ctx.server, emailA);
      const emailB = testEmail();
      const clientB = await registerClient(ctx.server, emailB);
      // Keep A's session cookie, but plant B's CSRF token (cookie + header).
      clientA.setCookie('borrowbox_csrf', clientB.csrfToken() as string);
      const res = await clientA.post('/api/v1/auth/logout', {});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CSRF_TOKEN_INVALID');
      // A's own session still works with A's own token.
      const clientA2 = await loginClient(ctx.server, emailA);
      expect((await clientA2.get('/api/v1/users/me')).status).toBe(200);
    });

    it('allows safe methods without a CSRF token', async () => {
      const client = new TestClient(ctx.server);
      const res = await client.get('/api/v1/health/live');
      expect(res.status).toBe(200);
    });
  });
});
