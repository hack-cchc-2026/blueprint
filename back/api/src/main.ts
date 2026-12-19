import 'reflect-metadata';
import 'dotenv/config';
import { demoEnabled } from './auth/demo-session';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { attachVoiceMediaStreamServer } from './voice/voice-realtime.bridge';

async function bootstrap() {
  demoEnabled();
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'error', 'warn', 'debug'],
  });
  app.setGlobalPrefix('api/v1');

  const httpAdapter = app.getHttpAdapter().getInstance();
  if (typeof httpAdapter?.disable === 'function') {
    httpAdapter.disable('x-powered-by');
  }

  const httpLogger = new Logger('HTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const started = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - started;
      const safeUrl = req.path;
      const msg = `${req.method} ${safeUrl} -> ${res.statusCode} (${ms}ms)`;
      if (res.statusCode >= 500) httpLogger.error(msg);
      else if (res.statusCode >= 400) httpLogger.warn(msg);
      else httpLogger.log(msg);
    });
    next();
  });

  const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim());

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  attachVoiceMediaStreamServer(app);

  const port = Number(process.env.PORT || process.env.API_PORT || '3000');
  await app.listen(port, '0.0.0.0');
  httpLogger.log(
    `Destraba API corriendo en http://0.0.0.0:${port}/api/v1 · resendConfigured=${Boolean(process.env.RESEND_API_KEY?.trim())} · voiceMode=${process.env.VOICE_TRANSPORT || 'real'} · waMode=${process.env.WA_TRANSPORT || 'real'}`,
  );
}

bootstrap();
