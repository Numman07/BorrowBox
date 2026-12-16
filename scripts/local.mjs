#!/usr/bin/env node
/**
 * BorrowBox local operations (Phase 13).
 *
 *   node scripts/local.mjs setup    first-time setup (never overwrites .env)
 *   node scripts/local.mjs doctor   check Node, .env, database, ports
 *   node scripts/local.mjs start    start API + web on loopback
 *   node scripts/local.mjs stop     stop the processes this script started
 *   node scripts/local.mjs backup   timestamped DB + uploads backup
 *   node scripts/local.mjs restore <backup-dir> --target-db <name> --target-uploads <dir>
 *
 * Safety rules: never overwrites an existing .env, never resets
 * a database, never kills processes it did not start, binds
 * loopback by default, and refuses restore targets that look
 * like the live database.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = join(ROOT, '.local-state.json');
const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

function log(message) {
  console.log(`[borrowbox] ${message}`);
}

function readEnv() {
  const path = join(ROOT, '.env');
  if (!existsSync(path)) return null;
  const env = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2].replace(/^"|"$/g, '');
  }
  return env;
}

function parseDbUrl(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port || '5432',
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ''),
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    shell: isWindows && command.endsWith('.cmd'),
  });
  return result;
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ port, host });
    socket.setTimeout(800);
    socket.once('connect', () => {
      socket.destroy();
      resolvePromise(true);
    });
    socket.once('error', () => resolvePromise(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolvePromise(false);
    });
  });
}

async function doctor() {
  let ok = true;
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  log(`Node ${process.versions.node} (${nodeMajor >= 20 ? 'ok' : 'TOO OLD - need 20+'})`);
  if (nodeMajor < 20) ok = false;

  const env = readEnv();
  if (env === null) {
    log('.env missing - run: npm run local:setup');
    return false;
  }
  log('.env present');
  if (!env.DATABASE_URL) {
    log('DATABASE_URL missing in .env');
    ok = false;
  } else {
    const db = parseDbUrl(env.DATABASE_URL);
    const reachable = await portOpen(
      Number(db.port),
      db.host === 'localhost' ? '127.0.0.1' : db.host,
    );
    log(
      `PostgreSQL at ${db.host}:${db.port} database "${db.database}": ${reachable ? 'reachable' : 'NOT reachable'}`,
    );
    if (!reachable) ok = false;
  }
  log(
    `MFA_ENCRYPTION_KEY: ${env.MFA_ENCRYPTION_KEY ? 'set' : 'not set (admin MFA enrollment disabled)'}`,
  );
  log(`HOST: ${env.HOST || '127.0.0.1 (default loopback)'}`);
  for (const [name, port] of [
    ['API', Number(env.PORT || 3000)],
    ['Web', 5173],
  ]) {
    const busy = await portOpen(port);
    log(`${name} port ${port}: ${busy ? 'already in use (running?)' : 'free'}`);
  }
  log(ok ? 'Doctor: ready.' : 'Doctor: problems found above.');
  return ok;
}

function setup() {
  const envPath = join(ROOT, '.env');
  if (existsSync(envPath)) {
    log('.env already exists - leaving it untouched.');
  } else {
    const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
    const sessionSecret = randomBytes(32).toString('base64');
    const mfaKey = randomBytes(32).toString('base64');
    const dbPassword = randomBytes(18).toString('base64url');
    let content = example
      .replaceAll('borrowbox:borrowbox@', `borrowbox:${dbPassword}@`)
      .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${sessionSecret}`)
      .replace(/^# MFA_ENCRYPTION_KEY=.*$/m, `MFA_ENCRYPTION_KEY=${mfaKey}`);
    if (!/^MFA_ENCRYPTION_KEY=/m.test(content)) content += `\nMFA_ENCRYPTION_KEY=${mfaKey}\n`;
    writeFileSync(envPath, content, { mode: 0o600 });
    log('Created .env with fresh local secrets and a unique database password.');
    log('Back up MFA_ENCRYPTION_KEY separately.');
    log('Create the database user with that password (see START-HERE.md), then re-run setup.');
    log('  (the password is in .env DATABASE_URL - it is never printed here)');
  }
  log('Installing dependencies (npm ci)...');
  const install = run(npm, ['ci', '--no-audit', '--no-fund']);
  if (install.status !== 0) {
    log('npm ci failed. Check your internet connection and Node version, then re-run setup.');
    process.exit(install.status ?? 1);
  }
  log('Generating Prisma client...');
  const generate = run(npm, ['run', 'prisma:generate']);
  if (generate.status !== 0) {
    log('Prisma generation failed.');
    process.exit(generate.status ?? 1);
  }
  // Validate configuration/connection before migrating.
  const env = readEnv();
  const db = parseDbUrl(env.DATABASE_URL);
  const probe = spawnSync(
    'psql',
    ['-h', db.host, '-p', db.port, '-U', db.user, '-d', db.database, '-tAc', 'SELECT 1'],
    { encoding: 'utf8', env: pgEnv(db), shell: isWindows },
  );
  if (probe.status !== 0) {
    log('Cannot connect with DATABASE_URL. Create the user/databases first (START-HERE.md),');
    log('check the password in .env matches, then re-run: npm run local:setup');
    process.exit(1);
  }
  log('Applying database migrations (forward only, never resets)...');
  const migrate = run(npm, ['run', 'prisma:migrate:deploy']);
  if (migrate.status !== 0) {
    log('Migration failed. Is PostgreSQL running and DATABASE_URL correct? See START-HERE.md.');
    process.exit(migrate.status ?? 1);
  }
  if (process.argv.includes('--demo')) {
    log('Seeding demo data (opt-in, idempotent)...');
    const seed = run(npm, ['run', 'db:seed']);
    if (seed.status !== 0) {
      log('Demo seed failed.');
      process.exit(seed.status ?? 1);
    }
  } else {
    log('Demo data NOT seeded. Add it later with: npm run local:setup -- --demo');
  }
  log('Setup complete. Start with: npm run local:start');
}

function start() {
  const env = readEnv();
  if (env === null) {
    log('No .env yet - run npm run local:setup first.');
    process.exit(1);
  }
  const apiPort = Number(env.PORT || 3000);
  const children = [];
  const spawnChild = (name, args) => {
    const child = spawn(npm, args, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: isWindows,
      detached: !isWindows,
    });
    children.push({ name, pid: child.pid });
    child.on('exit', (code) => log(`${name} exited (${code ?? 'signal'}).`));
    return child;
  };
  spawnChild('api', ['run', 'dev:api']);
  spawnChild('web', ['run', 'dev:web']);
  writeFileSync(
    STATE_FILE,
    JSON.stringify({ children, startedAt: new Date().toISOString() }, null, 2),
  );
  log(`API:  http://127.0.0.1:${apiPort}/api/v1/health/live`);
  log('Web:  http://localhost:5173');
  log('Press Ctrl+C to stop, or run npm run local:stop from another terminal.');
  const shutdown = () => {
    stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function stop() {
  if (!existsSync(STATE_FILE)) {
    log('No recorded local processes. Nothing to stop.');
    return;
  }
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  for (const child of state.children ?? []) {
    try {
      if (isWindows) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        process.kill(-child.pid, 'SIGTERM');
      }
      log(`Stopped ${child.name} (pid ${child.pid}).`);
    } catch {
      log(`${child.name} (pid ${child.pid}) was not running.`);
    }
  }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else out.push(full.slice(base.length + 1));
  }
  return out;
}

function pgEnv(db) {
  return { ...process.env, PGPASSWORD: db.password };
}

function backup() {
  const env = readEnv();
  if (env?.DATABASE_URL === undefined) {
    log('DATABASE_URL missing - cannot back up.');
    process.exit(1);
  }
  const db = parseDbUrl(env.DATABASE_URL);
  const version = spawnSync('pg_dump', ['--version'], { encoding: 'utf8', shell: isWindows });
  log(
    `pg_dump: ${(version.stdout || '').trim()} (use PostgreSQL 16 tools; newer majors can produce unrestorable dumps)`,
  );
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join(ROOT, 'backups', `borrowbox-${stamp}`);
  mkdirSync(dir, { recursive: true });
  const dumpPath = join(dir, 'database.dump');
  log(`Dumping database "${db.database}"...`);
  const dump = spawnSync(
    'pg_dump',
    ['-h', db.host, '-p', db.port, '-U', db.user, '-Fc', '-f', dumpPath, db.database],
    { stdio: 'inherit', env: pgEnv(db), shell: isWindows },
  );
  if (dump.status !== 0) {
    log('pg_dump failed. Is PostgreSQL client tools installed and on PATH?');
    process.exit(dump.status ?? 1);
  }
  const uploadDir = resolve(ROOT, env.UPLOAD_DIR || 'uploads');
  const files = [];
  if (existsSync(uploadDir)) {
    // Exclude the local mail outbox and other transient data.
    cpSync(uploadDir, join(dir, 'uploads'), {
      recursive: true,
      filter: (source) => !source.includes(`${join(uploadDir, 'outbox')}`),
    });
    for (const relative of listFiles(join(dir, 'uploads'))) {
      const full = join(dir, 'uploads', relative);
      files.push({
        path: `uploads/${relative}`,
        bytes: statSync(full).size,
        sha256: sha256File(full),
      });
    }
  }
  const manifest = {
    format: 'borrowbox-backup-v1',
    createdAt: new Date().toISOString(),
    database: db.database,
    dump: { path: 'database.dump', bytes: statSync(dumpPath).size, sha256: sha256File(dumpPath) },
    files,
    note: 'Secrets (.env, MFA_ENCRYPTION_KEY) are NOT in this backup. Store them separately.',
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  log(`Backup complete: ${dir}`);
  log('Keep the MFA_ENCRYPTION_KEY from .env somewhere separate and safe.');
}

function restore(args) {
  const backupDir = args[0];
  const targetDbIndex = args.indexOf('--target-db');
  const targetUploadsIndex = args.indexOf('--target-uploads');
  if (backupDir === undefined || targetDbIndex === -1 || targetUploadsIndex === -1) {
    log('Usage: restore <backup-dir> --target-db <name> --target-uploads <dir>');
    process.exit(1);
  }
  const targetDb = args[targetDbIndex + 1];
  const targetUploads = resolve(args[targetUploadsIndex + 1]);
  const env = readEnv();
  const liveDb = env?.DATABASE_URL ? parseDbUrl(env.DATABASE_URL).database : null;
  if (targetDb === liveDb || targetDb === 'borrowbox') {
    log(`Refusing to restore over "${targetDb}". Choose a separate disposable database name.`);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8'));
  for (const entry of manifest.files ?? []) {
    const full = join(backupDir, entry.path);
    if (!existsSync(full) || sha256File(full) !== entry.sha256) {
      log(`Manifest entry missing or corrupt: ${entry.path} - refusing restore.`);
      process.exit(1);
    }
  }
  const dumpPath = join(backupDir, 'database.dump');
  if (sha256File(dumpPath) !== manifest.dump.sha256) {
    log('Backup dump checksum mismatch - refusing to restore a corrupt backup.');
    process.exit(1);
  }
  const db = parseDbUrl(env.DATABASE_URL);
  log(`Creating database "${targetDb}"...`);
  const created = spawnSync('createdb', ['-h', db.host, '-p', db.port, '-U', db.user, targetDb], {
    stdio: 'inherit',
    env: pgEnv(db),
    shell: isWindows,
  });
  if (created.status !== 0) {
    log(
      'Could not create the target database (the app role intentionally cannot). ' +
        `Create it once as the PostgreSQL admin: createdb -U postgres ${targetDb} ` +
        `then re-run restore. Continuing in case it already exists...`,
    );
  }
  const existing = spawnSync(
    'psql',
    [
      '-h',
      db.host,
      '-p',
      db.port,
      '-U',
      db.user,
      '-d',
      targetDb,
      '-tAc',
      "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'",
    ],
    { encoding: 'utf8', env: pgEnv(db), shell: isWindows },
  );
  if (existing.status === 0 && Number(existing.stdout.trim()) > 0) {
    log(`Target database "${targetDb}" is not empty - refusing restore.`);
    process.exit(1);
  }
  if (existsSync(targetUploads) && readdirSync(targetUploads).length > 0) {
    log(`Target uploads folder "${targetUploads}" is not empty - refusing restore.`);
    process.exit(1);
  }
  log('Restoring dump...');
  const restoreResult = spawnSync(
    'pg_restore',
    ['-h', db.host, '-p', db.port, '-U', db.user, '-d', targetDb, '--no-owner', dumpPath],
    { stdio: 'inherit', env: pgEnv(db), shell: isWindows },
  );
  if (restoreResult.status !== 0) {
    log('pg_restore failed. The target database is NOT verified - do not use it.');
    process.exit(1);
  }
  const uploadsSource = join(backupDir, 'uploads');
  if (existsSync(uploadsSource)) {
    mkdirSync(targetUploads, { recursive: true });
    cpSync(uploadsSource, targetUploads, { recursive: true });
    log(`Uploads restored to ${targetUploads}`);
  }
  log(`Restore finished into "${targetDb}". Point a test .env at it to verify journeys.`);
}

const command = process.argv[2];
if (command === 'doctor') process.exit((await doctor()) ? 0 : 1);
else if (command === 'setup') setup();
else if (command === 'start') start();
else if (command === 'stop') stop();
else if (command === 'backup') backup();
else if (command === 'restore') restore(process.argv.slice(3));
else {
  log('Commands: setup | doctor | start | stop | backup | restore');
  process.exit(1);
}
