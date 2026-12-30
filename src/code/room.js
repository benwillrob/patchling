import { settings } from '../config.js';
import { app, stats } from '../model.js';
import { contextFor, weightsGB } from '../memory.js';
import { isRemote, roomOf } from '../remote.js';
import { learn, learned, room } from '../room.js';

export { learn, learned, room };
app.name = 'Patchling Code';
// What fits now: what the loaded model was given, or what it will get.
export const budget = (model) => (isRemote(model) ? roomOf() : 0) || stats.context || room(model) || contextFor(weightsGB(model), settings.memoryCapGB, settings.maxContext);
