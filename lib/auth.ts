/**
 * Server-Side Admin Authentication & Session Security Module
 * Requirements: Section 1.3, Section 17.1-17.2
 *
 * Security Safeguards:
 *  - Scrypt password hashing with per-credential random salt & timingSafeEqual verification
 *  - Optional process.env.ADMIN_PASSCODE override (always takes precedence when configured)
 *  - First-run atomic Admin Setup/Claim flow when ADMIN_PASSCODE is unset and no hash exists yet
 *  - HMAC-SHA256 signed Bearer tokens held in client React memory (never localStorage/sessionStorage)
 *  - Server-side revocation set for logout + 12-hour token expiry
 *  - Signing key reads process.env.SESSION_SECRET with in-memory crypto.randomBytes(32) fallback
 */

import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { NextRequest, NextResponse } from 'next/server';
import { getDb, runInTransaction } from './db/database';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// In-memory signing secret fallback (never persisted to disk or .env.example)
const globalForAuth = globalThis as unknown as {
  __rosterSessionSecret?: Buffer;
  __rosterRevokedJtis?: Set<string>;
};

function getSigningKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  if (!globalForAuth.__rosterSessionSecret) {
    globalForAuth.__rosterSessionSecret = crypto.randomBytes(32);
  }
  return globalForAuth.__rosterSessionSecret;
}

function getRevokedJtis(): Set<string> {
  if (!globalForAuth.__rosterRevokedJtis) {
    globalForAuth.__rosterRevokedJtis = new Set<string>();
  }
  return globalForAuth.__rosterRevokedJtis;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPasswordHash(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface AdminAuthStatus {
  mode: 'ENV_PASSCODE' | 'CLAIMED_PASSWORD' | 'NEEDS_FIRST_RUN_SETUP';
  username: string;
  isConfigured: boolean;
}

export function getAdminAuthStatus(db: DatabaseSync = getDb()): AdminAuthStatus {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    return {
      mode: 'ENV_PASSCODE',
      username: 'admin',
      isConfigured: true,
    };
  }

  const row = db
    .prepare('SELECT username FROM admin_credentials WHERE id = 1')
    .get() as { username: string } | undefined;

  if (row) {
    return {
      mode: 'CLAIMED_PASSWORD',
      username: row.username,
      isConfigured: true,
    };
  }

  return {
    mode: 'NEEDS_FIRST_RUN_SETUP',
    username: 'admin',
    isConfigured: false,
  };
}

/**
 * Atomically claims the initial Admin password on first run.
 * Locked immediately once claimed or if process.env.ADMIN_PASSCODE is configured.
 */
export function claimFirstRunAdminPassword(
  username: string,
  password: string,
  db: DatabaseSync = getDb()
): { ok: true; username: string } | { ok: false; error: string; status: number } {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    return {
      ok: false,
      error: 'Admin passcode is managed via server environment configuration.',
      status: 409,
    };
  }

  if (password.length < 8) {
    return {
      ok: false,
      error: 'Password must be at least 8 characters long.',
      status: 400,
    };
  }

  const cleanUser = username.trim() || 'admin';
  const { hash, salt } = hashPassword(password);
  const now = new Date().toISOString();

  return runInTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM admin_credentials WHERE id = 1')
      .get() as { id: number } | undefined;

    if (existing) {
      return {
        ok: false as const,
        error: 'Admin account has already been set up. Please sign in.',
        status: 409,
      };
    }

    db.prepare(
      `INSERT INTO admin_credentials (id, username, password_hash, salt, claimed_at, updated_at)
       VALUES (1, ?, ?, ?, ?, ?)`
    ).run(cleanUser, hash, salt, now, now);

    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, previous_value, new_value, reason, created_at)
       VALUES (?, 'ADMIN_FIRST_RUN_SETUP', 'AUTH', 'admin', NULL, ?, 'Initial admin password claimed', ?)`
    ).run(cleanUser, JSON.stringify({ username: cleanUser }), now);

    return { ok: true as const, username: cleanUser };
  });
}

export function verifyAdminCredentials(
  username: string,
  password: string,
  db: DatabaseSync = getDb()
): { ok: true; username: string } | { ok: false; error: string } {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    if (timingSafeEqualString(password, envPasscode)) {
      return { ok: true, username: username.trim() || 'নার্সিং সুপারভাইজার' };
    }
    return { ok: false, error: 'ভুল ইউজারনেম বা পাসওয়ার্ড দেওয়া হয়েছে।' };
  }

  const row = db
    .prepare('SELECT username, password_hash, salt FROM admin_credentials WHERE id = 1')
    .get() as { username: string; password_hash: string; salt: string } | undefined;

  if (!row) {
    return { ok: false, error: 'নার্সিং সুপারভাইজার অ্যাকাউন্ট এখনো সেটআপ করা হয়নি।' };
  }

  const userMatches =
    !username.trim() || row.username.toLowerCase() === username.trim().toLowerCase();
  if (!userMatches) {
    return { ok: false, error: 'ভুল ইউজারনেম বা পাসওয়ার্ড দেওয়া হয়েছে।' };
  }

  if (!verifyPasswordHash(password, row.password_hash, row.salt)) {
    return { ok: false, error: 'ভুল ইউজারনেম বা পাসওয়ার্ড দেওয়া হয়েছে।' };
  }

  return { ok: true, username: row.username };
}

/**
 * Re-verifies the Nursing Supervisor's password before executing any rule override.
 */
export function verifySupervisorPassword(
  password: string,
  sessionUsername?: string,
  db: DatabaseSync = getDb()
): { ok: true } | { ok: false; error: string } {
  if (!password || password.trim().length === 0) {
    return { ok: false, error: 'নিয়ম ওভাররাইড করার জন্য নার্সিং সুপারভাইজারের পাসওয়ার্ড দিন।' };
  }
  const check = verifyAdminCredentials(sessionUsername ?? '', password, db);
  if (!check.ok) {
    return { ok: false, error: 'সুপারভাইজারের পাসওয়ার্ড মেলেনি। ওভাররাইড বাতিল করা হয়েছে।' };
  }
  return { ok: true };
}

export function changeAdminPassword(
  currentPassword: string,
  newPassword: string,
  actor: string,
  db: DatabaseSync = getDb()
): { ok: true } | { ok: false; error: string } {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && envPasscode.length > 0) {
    return {
      ok: false,
      error: 'Admin passcode is controlled by server environment variable ADMIN_PASSCODE.',
    };
  }
  if (newPassword.length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters.' };
  }

  const row = db
    .prepare('SELECT username, password_hash, salt FROM admin_credentials WHERE id = 1')
    .get() as { username: string; password_hash: string; salt: string } | undefined;

  if (!row || !verifyPasswordHash(currentPassword, row.password_hash, row.salt)) {
    return { ok: false, error: 'Current password is incorrect.' };
  }

  const { hash, salt } = hashPassword(newPassword);
  const now = new Date().toISOString();
  runInTransaction(db, () => {
    db.prepare('UPDATE admin_credentials SET password_hash = ?, salt = ?, updated_at = ? WHERE id = 1').run(
      hash,
      salt,
      now
    );
    db.prepare(
      `INSERT INTO audit_logs (actor, action, entity_type, entity_id, previous_value, new_value, reason, created_at)
       VALUES (?, 'ADMIN_PASSWORD_CHANGED', 'AUTH', 'admin', NULL, NULL, 'Admin rotated password', ?)`
    ).run(actor, now);
  });

  return { ok: true };
}

export interface AdminSessionPayload {
  sub: string;
  role: 'ADMIN';
  jti: string;
  iat: number;
  exp: number;
}

export function issueAdminToken(username: string): { token: string; expiresAt: string } {
  const now = Date.now();
  const payload: AdminSessionPayload = {
    sub: username,
    role: 'ADMIN',
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function verifyAdminToken(token: string | null | undefined): AdminSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  if (!timingSafeEqualString(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as AdminSessionPayload;

    if (payload.role !== 'ADMIN' || !payload.jti || !payload.exp) return null;
    if (Date.now() > payload.exp) return null;
    if (getRevokedJtis().has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function revokeAdminToken(token: string | null | undefined): void {
  const payload = verifyAdminToken(token);
  if (payload?.jti) {
    getRevokedJtis().add(payload.jti);
  }
}

export function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Enforces server-side Admin authentication on every protected route.
 * Public viewers receive 401 Unauthorized on any write/admin endpoint.
 */
export function requireAdmin(
  req: NextRequest
): { session: AdminSessionPayload; errorResponse: null } | { session: null; errorResponse: NextResponse } {
  const token = extractBearerToken(req);
  const session = verifyAdminToken(token);
  if (!session) {
    return {
      session: null,
      errorResponse: NextResponse.json(
        { error: 'Admin authentication required. Public viewers have read-only access.' },
        { status: 401 }
      ),
    };
  }
  return { session, errorResponse: null };
}
