import { Router } from 'express';
import * as auth from '../controllers/authController.js';
import { requireOwner } from '../middleware/auth.js';
import { requireJson } from '../middleware/requests.js';

const router = Router();
router.post('/login', requireJson, auth.login);
router.post('/logout', requireOwner, requireJson, auth.logout);
export default router;
