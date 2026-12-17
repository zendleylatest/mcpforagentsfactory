import { Router } from 'express';
import * as agent from '../controllers/agentController.js';

const router = Router();
router.post('/claim', agent.claim);
router.post('/jobs/:id/events', agent.addEvent);
router.post('/jobs/:id/finish', agent.finish);
export default router;
