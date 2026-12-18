import { Router } from 'express';
import { requireAgent, requireOwner } from '../middleware/auth.js';
import { notFound } from '../middleware/errors.js';
import { requireJson } from '../middleware/requests.js';
import agentRoutes from './agentRoutes.js';
import appRoutes from './appRoutes.js';
import authRoutes from './authRoutes.js';
import checklistRoutes from './checklistRoutes.js';
import eventRoutes from './eventRoutes.js';
import jobRoutes from './jobRoutes.js';

const router = Router();
router.use('/agent', requireAgent, requireJson, agentRoutes, notFound);
router.use(authRoutes);
router.use(requireOwner, requireJson); // everything below needs the owner's session
router.use('/apps', appRoutes);
router.use('/checklists', checklistRoutes);
router.use('/jobs', jobRoutes);
router.use('/events', eventRoutes);
router.use(notFound);
export default router;
