import type { Request, Response } from 'express';
import { healthService } from '../services/health.service';
import type { ApiResponse, HealthStatus } from '../types';

export const getHealth = (_req: Request, res: Response<ApiResponse<HealthStatus>>): void => {
  const data = healthService.getStatus();
  res.status(data.status === 'ok' ? 200 : 503).json({ success: data.status === 'ok', data });
};
