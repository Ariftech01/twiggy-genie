import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  port: num(process.env.PORT, 4000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || 'file:./dev.db',
  jwtSecret:
    process.env.JWT_SECRET ||
    'twiggy-genie-dev-secret-do-not-use-in-production',
  tokenTtlSeconds: num(process.env.TOKEN_TTL_SECONDS, 86400),
  confirmationTtlSeconds: num(process.env.CONFIRMATION_TTL_SECONDS, 300),
  highValueThresholdInr: num(process.env.HIGH_VALUE_THRESHOLD_INR, 2000),
  avgTravelSpeedKmph: num(process.env.AVG_TRAVEL_SPEED_KMPH, 22),
  roadDistanceMultiplier: num(process.env.ROAD_DISTANCE_MULTIPLIER, 1.3),
  baseDeliveryFeeInr: num(process.env.BASE_DELIVERY_FEE_INR, 30),
  freeDeliveryThresholdInr: num(process.env.FREE_DELIVERY_THRESHOLD_INR, 499),
  orderSimulatorEnabled: process.env.ORDER_SIMULATOR_ENABLED !== 'false',
  orderSimulatorIntervalMs: num(process.env.ORDER_SIMULATOR_INTERVAL_MS, 15000),
  enforceOpenHours: process.env.ENFORCE_OPEN_HOURS === 'true',
  llmProvider: (process.env.LLM_PROVIDER || 'auto') as
    | 'gemini'
    | 'openai'
    | 'auto',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiBaseUrl: (
    process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'
  ).replace(/\/$/, ''),
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
};

/**
 * Fails fast in production so the backend can NEVER silently fall back
 * to SQLite or a default dev JWT secret.
 */
export function assertProductionConfig(): void {
  if (env.nodeEnv !== 'production') return;

  if (!process.env.DATABASE_URL) {
    throw new Error(
      'Production startup aborted: DATABASE_URL is required when NODE_ENV=production.'
    );
  }
  if (process.env.DATABASE_URL.trim().startsWith('file:')) {
    throw new Error(
      'Production startup aborted: SQLite (file:) DATABASE_URL is forbidden in production. Use PostgreSQL.'
    );
  }
  if (
    !process.env.JWT_SECRET ||
    process.env.JWT_SECRET.includes('dev-secret') ||
    process.env.JWT_SECRET.length < 16
  ) {
    throw new Error(
      'Production startup aborted: a strong JWT_SECRET (>= 16 chars) is required in production.'
    );
  }
}

export function hasExternalLlm(): boolean {
  if (env.llmProvider === 'gemini') return Boolean(env.geminiApiKey);
  if (env.llmProvider === 'openai') return Boolean(env.openaiApiKey);
  return Boolean(env.geminiApiKey || env.openaiApiKey);
}

export function activeLlmProvider(): 'gemini' | 'openai' | 'local' {
  if (env.llmProvider === 'gemini' && env.geminiApiKey) return 'gemini';
  if (env.llmProvider === 'openai' && env.openaiApiKey) return 'openai';
  if (env.geminiApiKey) return 'gemini';
  if (env.openaiApiKey) return 'openai';
  return 'local';
}
