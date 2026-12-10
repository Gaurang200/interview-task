import { Router } from 'express';
import {
  deleteDocument,
  extractDocument,
  getDocumentPage,
  listDocumentChunks,
  listDocumentPages,
  getDocument,
  listDocuments,
  uploadDocument,
} from '../controllers/document.controller';
import { authenticate } from '../middleware/authenticate';
import { uploadSingleFile } from '../middleware/upload';
import { validate } from '../middleware/validate';
import { documentIdSchema, listDocumentsSchema, listPagesSchema, pageNumberSchema } from '../validators/document.validator';

const router = Router();

// Authenticate first so unauthenticated requests never write to disk.
router.use(authenticate);

router.post('/upload', uploadSingleFile, uploadDocument);
router.get('/', validate(listDocumentsSchema), listDocuments);
router.get('/:id', validate(documentIdSchema), getDocument);
router.post('/:id/extract', validate(documentIdSchema), extractDocument);
router.get('/:id/pages', validate(listPagesSchema), listDocumentPages);
router.get('/:id/pages/:pageNumber', validate(pageNumberSchema), getDocumentPage);
router.get('/:id/chunks', validate(listPagesSchema), listDocumentChunks);
router.delete('/:id', validate(documentIdSchema), deleteDocument);

export default router;
