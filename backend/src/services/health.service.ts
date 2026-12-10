import mongoose from 'mongoose';
import { env } from '../config/env';
import type { HealthStatus } from '../types';

const DB_STATES: Record<number, HealthStatus['database']> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

export const healthService = {
  getStatus(): HealthStatus {
    const database = DB_STATES[mongoose.connection.readyState] ?? 'disconnected';
    return {
      status: database === 'connected' ? 'ok' : 'degraded',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
      database,
    };
  },
};
