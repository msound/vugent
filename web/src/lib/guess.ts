// Guessing a box's layer from its folder's name (ADR 0011), until language plugins can tell from libraries and
// imports (#47). The guess picks a role, not a layer name or place, so it keeps working after layers are renamed or
// reordered. It is only shown, never saved.

import type { Role } from './api';

/** The last part of a folder's path that suggests each role. Grow this list as it is used. */
export const FOLDER_NAMES: Record<Role, string[]> = {
  entry: ['handler', 'handlers', 'http', 'api', 'routes', 'controller', 'web'],
  business: ['service', 'services', 'usecase', 'app'],
  model: ['model', 'models', 'domain', 'entity'],
  storage: [
    'store',
    'storage',
    'db',
    'repository',
    'repo',
    'dao',
    'persistence',
  ],
};

const ROLES = new Map(
  Object.entries(FOLDER_NAMES).flatMap(([role, names]) =>
    names.map((name) => [name, role as Role]),
  ),
);

/** The role the last part of `path` suggests, whatever its case, if any. */
export function guessRole(path: string): Role | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return ROLES.get(name);
}
