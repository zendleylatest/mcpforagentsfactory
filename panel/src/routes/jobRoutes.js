import { Router } from 'express';
import * as jobs from '../controllers/jobController.js';

const router = Router();
router.get('/', jobs.list);
router.post('/', jobs.create);
router.post('/:id/cancel', jobs.cancel);
router.post('/:id/requeue', jobs.requeue);
export default router;
