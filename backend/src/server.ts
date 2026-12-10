import type { Server } from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { env } from './config/env';
import { ensureStorageDir } from './utils/storage';
import { DocumentPage } from './models';
import { extractionService, maintenanceService } from './services/container';
import { logger } from './utils/logger';

let server: Server | undefined;

async function bootstrap(): Promise<void> {
  await ensureStorageDir();
  await connectDatabase();
  // Pages used to be unique per (document, page); versioning needs (document, version, page). Drop the stale index.
  await DocumentPage.syncIndexes().catch((err: unknown) => logger.warn('DocumentPage index sync failed', err));
  await extractionService.recoverInterrupted();
  maintenanceService.start(env.MAINTENANCE_INTERVAL_MS);
  server = createApp().listen(env.PORT, () => {
    logger.info(`ViralLens API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });
}

async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} received, shutting down`);
  maintenanceService.stop();
  server?.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', reason);
  void shutdown('unhandledRejection');
});

bootstrap().catch((err) => {
  logger.error('Failed to start server', err);
  process.exit(1);
});
