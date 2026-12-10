import { Router } from 'express';
import { ask } from '../controllers/chat.controller';
import { authenticate } from '../middleware/authenticate';
import { chatRateLimiter } from '../middleware/rateLimiter';
import { validate } from '../middleware/validate';
import { askSchema } from '../validators/chat.validator';

const router = Router();

router.post('/ask', authenticate, chatRateLimiter, validate(askSchema), ask);

export default router;
