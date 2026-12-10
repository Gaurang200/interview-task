import { Router } from 'express';
import authRoutes from './auth.routes';
import chatRoutes from './chat.routes';
import documentRoutes from './document.routes';
import healthRoutes from './health.routes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/chat', chatRoutes);
router.use('/documents', documentRoutes);
router.use('/health', healthRoutes);

export default router;
