import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Program } from './types';
import type { Catalogue, Equipment } from './plan.mts';

const CONTENT = join(process.cwd(), 'content', 'gym');

/* EVERY `$`-PREFIXED KEY AND `goal` STAY ON THE SERVER. They are the record behind the program (his words, the lock
 * and why), written for whoever edits the file, and they have no business on a phone in a gym. */
function strip<T>(value: T): T {
  if (Array.isArray(value)) return value.map(strip) as unknown as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('$')).map(([k, v]) => [k, strip(v)])) as T;
  }
  return value;
}
const read = async <T>(file: string): Promise<T> => strip(JSON.parse(await readFile(join(CONTENT, file), 'utf8')) as T);

export const loadProgram = () => read<Program>('program.json');
export const loadCatalogue = () => read<Catalogue>('movements.json');
export const loadEquipment = () => read<Equipment>('equipment.json');
