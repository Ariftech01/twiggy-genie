import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { env, assertProductionConfig } from './config/env.js';
import { registerRoutes } from './api/routes/index.js';
import { startOrderSimulator, stopOrderSimulator } from './simulator/index.js';
import { AppError } from './utils/errors.js';
import { prisma } from './database/prisma.js';

export async function buildApp() {
  const app = Fastify({
    logger: env.nodeEnv === 'development',
    bodyLimit: 1024 * 1024, // 1 MB
  });

  await app.register(cors, {
    origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'mcp-session-id'],
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Invalid request payload.',
        details: err.flatten(),
      });
    }
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
        details: err.details,
      });
    }
    app.log.error(err);
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(statusCode).send({
      error: statusCode === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      message:
        env.nodeEnv === 'production' && statusCode === 500
          ? 'An internal server error occurred.'
          : err instanceof Error
            ? err.message
            : 'Request error',
    });
  });

  await registerRoutes(app);
  return app;
}

async function main() {
  assertProductionConfig();
  const app = await buildApp();
  startOrderSimulator();

  const shutdown = async () => {
    stopOrderSimulator();
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: env.port, host: env.host });
  console.log(`Twiggy Genie API running on http://localhost:${env.port}`);
  console.log(`MCP Streamable HTTP endpoint: http://localhost:${env.port}/mcp`);
}

if (process.argv[1]?.includes('index')) {
  main().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
