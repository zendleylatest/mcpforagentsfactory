import { Router } from 'express';
import * as events from '../controllers/eventController.js';

const router = Router();
router.get('/', events.list);
export default router;
