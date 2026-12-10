import { Router } from 'express';
import { getHealth } from '../controllers/health.controller';
import { validate } from '../middleware/validate';
import { healthSchema } from '../validators/health.validator';

const router = Router();

router.get('/', validate(healthSchema), getHealth);

export default router;
