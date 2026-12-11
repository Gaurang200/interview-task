import { Router } from 'express';
import { ask, deleteConversation, getConversation, listConversations } from '../controllers/chat.controller';
import { authenticate } from '../middleware/authenticate';
import { chatRateLimiter } from '../middleware/rateLimiter';
import { validate } from '../middleware/validate';
import { askSchema, conversationIdSchema } from '../validators/chat.validator';

const router = Router();

router.post('/ask', authenticate, chatRateLimiter, validate(askSchema), ask);
router.get('/conversations', authenticate, listConversations);
router.get('/conversations/:id', authenticate, validate(conversationIdSchema), getConversation);
router.delete('/conversations/:id', authenticate, validate(conversationIdSchema), deleteConversation);

export default router;
