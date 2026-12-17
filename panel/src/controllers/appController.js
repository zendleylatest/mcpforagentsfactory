import * as apps from '../models/appModel.js';
import { appFields, toId } from '../utils/validate.js';

export const list = async (req, res) => res.json(await apps.findAll());

export const create = async (req, res) => res.status(201).json({ id: await apps.create(appFields(req.body)) });

export async function update(req, res) {
  const id = toId(req.params.id);
  if (typeof req.body.paused === 'boolean') await apps.setPaused(id, req.body.paused);
  else await apps.update(id, appFields(req.body));
  res.json({ ok: true });
}
