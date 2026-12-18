import * as templates from '../models/templateModel.js';
import { checklistFields } from '../utils/validate.js';

export const get = async (req, res) => res.json(await templates.getChecklists());

export async function save(req, res) {
  if (req.body.reset === true) await templates.resetChecklists();
  else await templates.saveChecklists(checklistFields(req.body.checklists));
  res.json(await templates.getChecklists());
}
