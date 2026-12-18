import { Router } from 'express';
import * as checklists from '../controllers/checklistController.js';

const router = Router();
router.get('/', checklists.get);
router.put('/', checklists.save);
export default router;
