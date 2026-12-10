import { Router } from 'express';
import {
  deleteDocument,
  getDocument,
  listDocuments,
  uploadDocument,
} from '../controllers/document.controller';
import { authenticate } from '../middleware/authenticate';
import { uploadSingleFile } from '../middleware/upload';
import { validate } from '../middleware/validate';
import { documentIdSchema, listDocumentsSchema } from '../validators/document.validator';

const router = Router();

// Authenticate first so unauthenticated requests never write to disk.
router.use(authenticate);

router.post('/upload', uploadSingleFile, uploadDocument);
router.get('/', validate(listDocumentsSchema), listDocuments);
router.get('/:id', validate(documentIdSchema), getDocument);
router.delete('/:id', validate(documentIdSchema), deleteDocument);

export default router;
