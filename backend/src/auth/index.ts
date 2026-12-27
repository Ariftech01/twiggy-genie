import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { prisma, parseJsonArray } from '../database/prisma.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { getCityCenter } from '../utils/geo.js';
import {
  normalizeAllergens,
  normalizeDiet,
  SupportedDiet,
} from '../guardrails/index.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isEvalUser: boolean;
  profile: {
    address: string;
    city: string;
    lat: number;
    lng: number;
    diet: SupportedDiet;
    allergens: string[];
    defaultBudget: number;
  };
}

interface JwtPayload {
  sub: string;
  email: string;
  isEval?: boolean;
  jti: string;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function formatAuthUser(userId: string): Promise<AuthUser> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user || !user.profile) {
    throw new AppError('User account not found', 401, 'UNAUTHORIZED');
  }
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isEvalUser: user.isEvalUser,
    profile: {
      address: user.profile.address,
      city: user.profile.city,
      lat: user.profile.lat,
      lng: user.profile.lng,
      diet: normalizeDiet(user.profile.diet),
      allergens: parseJsonArray(user.profile.allergensJson),
      defaultBudget: user.profile.defaultBudget,
    },
  };
}

async function issueToken(userId: string, email: string, isEval: boolean) {
  const jti = crypto.randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + env.tokenTtlSeconds * 1000);
  const token = jwt.sign(
    { sub: userId, email, isEval, jti } satisfies JwtPayload,
    env.jwtSecret,
    { expiresIn: env.tokenTtlSeconds }
  );

  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt,
    },
  });

  return { token, expiresAt };
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  address?: string;
  city?: string;
  diet?: string;
  allergens?: string[];
  defaultBudget?: number;
}) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AppError(
      'An account with this email already exists.',
      409,
      'EMAIL_EXISTS'
    );
  }

  const city = input.city?.trim() || 'Bengaluru';
  const coords = getCityCenter(city);
  const diet = input.diet ? normalizeDiet(input.diet) : 'veg';
  const allergens = input.allergens ? normalizeAllergens(input.allergens) : [];
  const passwordHash = await bcrypt.hash(input.password, 10);

  const user = await prisma.user.create({
    data: {
      name: input.name.trim(),
      email,
      passwordHash,
      isEvalUser: false,
      profile: {
        create: {
          address: input.address?.trim() || `${city} City Centre`,
          city,
          lat: coords.lat,
          lng: coords.lng,
          diet,
          allergensJson: JSON.stringify(allergens),
          defaultBudget: input.defaultBudget ?? 500,
        },
      },
    },
  });

  const { token, expiresAt } = await issueToken(user.id, user.email, false);
  const authUser = await formatAuthUser(user.id);
  return { token, expiresAt, user: authUser };
}

export async function loginUser(input: { email: string; password: string }) {
  const email = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }
  const ok = await bcrypt.compare(input.password, user.passwordHash);
  if (!ok) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }
  const { token, expiresAt } = await issueToken(
    user.id,
    user.email,
    user.isEvalUser
  );
  const authUser = await formatAuthUser(user.id);
  return { token, expiresAt, user: authUser };
}

/**
 * Required automated evaluation contract: POST /api/eval/token
 * Always creates a brand-new isolated user and profile in the database.
 */
export async function createEvalToken(input: {
  diet: string;
  allergens?: string[];
  city: string;
  budget?: number;
  address?: string;
}) {
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens ?? []);
  const city = input.city.trim() || 'Bengaluru';
  const coords = getCityCenter(city);
  const budget = input.budget && input.budget > 0 ? Math.round(input.budget) : 500;
  const suffix = crypto.randomBytes(6).toString('hex');
  const email = `eval_${Date.now()}_${suffix}@twiggy-eval.local`;
  const passwordHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 6);

  const user = await prisma.user.create({
    data: {
      name: `Eval User (${diet}, ${city})`,
      email,
      passwordHash,
      isEvalUser: true,
      profile: {
        create: {
          address: input.address?.trim() || `${city} City Centre`,
          city,
          lat: coords.lat,
          lng: coords.lng,
          diet,
          allergensJson: JSON.stringify(allergens),
          defaultBudget: budget,
        },
      },
    },
  });

  const { token, expiresAt } = await issueToken(user.id, user.email, true);
  return { token, expiresAt, userId: user.id };
}

export async function verifyBearerToken(authHeader?: string): Promise<AuthUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(
      'Missing or malformed Authorization Bearer token.',
      401,
      'UNAUTHORIZED'
    );
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new AppError('Empty bearer token.', 401, 'UNAUTHORIZED');
  }

  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, env.jwtSecret) as JwtPayload;
  } catch {
    throw new AppError('Invalid or expired bearer token.', 401, 'UNAUTHORIZED');
  }

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new AppError('Session is revoked or expired.', 401, 'UNAUTHORIZED');
  }

  return formatAuthUser(payload.sub);
}

export async function revokeBearerToken(authHeader?: string): Promise<void> {
  if (!authHeader?.startsWith('Bearer ')) return;
  const token = authHeader.slice(7).trim();
  if (!token) return;
  await prisma.session.updateMany({
    where: { tokenHash: hashToken(token) },
    data: { revokedAt: new Date() },
  });
}

export async function updateUserProfile(
  userId: string,
  input: {
    name?: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    defaultBudget?: number;
  }
): Promise<AuthUser> {
  if (input.name !== undefined) {
    await prisma.user.update({
      where: { id: userId },
      data: { name: input.name.trim() },
    });
  }

  const data: Record<string, unknown> = {};
  if (input.address !== undefined) data.address = input.address.trim();
  if (input.city !== undefined) {
    data.city = input.city.trim();
    if (input.lat === undefined || input.lng === undefined) {
      const coords = getCityCenter(input.city);
      data.lat = coords.lat;
      data.lng = coords.lng;
    }
  }
  if (input.lat !== undefined) data.lat = input.lat;
  if (input.lng !== undefined) data.lng = input.lng;
  if (input.diet !== undefined) data.diet = normalizeDiet(input.diet);
  if (input.allergens !== undefined) {
    data.allergensJson = JSON.stringify(normalizeAllergens(input.allergens));
  }
  if (input.defaultBudget !== undefined) {
    data.defaultBudget = Math.max(50, Math.round(input.defaultBudget));
  }

  if (Object.keys(data).length > 0) {
    await prisma.userProfile.update({
      where: { userId },
      data,
    });
  }

  return formatAuthUser(userId);
}
