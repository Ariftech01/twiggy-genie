import type { FastifyReply, FastifyRequest } from 'fastify';
import { verifyBearerToken, type AuthUser } from '../../auth/index.js';
import { AppError } from '../../utils/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    request.authUser = await verifyBearerToken(request.headers.authorization);
  } catch (err) {
    const code = err instanceof AppError ? err.statusCode : 401;
    const msg =
      err instanceof Error ? err.message : 'Unauthorized';
    reply.code(code).send({
      error: err instanceof AppError ? err.code : 'UNAUTHORIZED',
      message: msg,
    });
  }
}
