import { Router } from 'express';
import {
  deleteDocument,
  extractDocument,
  getDocumentPage,
  listDocumentVersions,
  uploadDocumentVersion,
  listDocumentChunks,
  listDocumentPages,
  searchDocuments,
  getDocument,
  listDocuments,
  uploadDocument,
} from '../controllers/document.controller';
import { authenticate } from '../middleware/authenticate';
import { uploadSingleFile } from '../middleware/upload';
import { ensureDocumentAccessible } from '../middleware/documentAccess';
import { searchRateLimiter } from '../middleware/rateLimiter';
import { validate } from '../middleware/validate';
import { documentIdSchema, listDocumentsSchema, listPagesSchema, pageNumberSchema, searchSchema } from '../validators/document.validator';

const router = Router();

// Authenticate first so unauthenticated requests never write to disk.
router.use(authenticate);

router.post('/search', searchRateLimiter, validate(searchSchema), searchDocuments);
router.post('/upload', uploadSingleFile, uploadDocument);
router.get('/', validate(listDocumentsSchema), listDocuments);
router.get('/:id', validate(documentIdSchema), getDocument);
// Newer version of an existing document. Access is checked BEFORE multer so strangers write no bytes.
router.post('/:id/versions', validate(documentIdSchema), ensureDocumentAccessible, uploadSingleFile, uploadDocumentVersion);
router.get('/:id/versions', validate(documentIdSchema), listDocumentVersions);
router.post('/:id/extract', validate(documentIdSchema), extractDocument);
router.get('/:id/pages', validate(listPagesSchema), listDocumentPages);
router.get('/:id/pages/:pageNumber', validate(pageNumberSchema), getDocumentPage);
router.get('/:id/chunks', validate(listPagesSchema), listDocumentChunks);
router.delete('/:id', validate(documentIdSchema), deleteDocument);

export default router;
