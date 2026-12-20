import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { newUuid } from '../utils/crypto.js';

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = (req.headers['x-request-id'] as string) || newUuid();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const msg =
        typeof body === 'string'
          ? body
          : ((body as Record<string, unknown>).message ?? exception.message);

      res.status(status).json({
        statusCode: status,
        code: HttpStatus[status] || 'HTTP_ERROR',
        message: Array.isArray(msg) ? msg.join('; ') : String(msg),
        details: typeof body === 'object' ? body : undefined,
        requestId,
      });
      return;
    }

    const err = exception as Error;
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: err?.message || 'Unexpected internal error',
      requestId,
    });
  }
}
