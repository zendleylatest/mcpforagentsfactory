import { Router } from 'express';
import * as apps from '../controllers/appController.js';

const router = Router();
router.get('/', apps.list);
router.post('/', apps.create);
router.put('/:id', apps.update);
export default router;
