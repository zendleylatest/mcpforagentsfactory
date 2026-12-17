import * as events from '../models/eventModel.js';
import { toId } from '../utils/validate.js';

export const list = async (req, res) => res.json(await events.findAfter(toId(req.query.job), toId(req.query.after)));
