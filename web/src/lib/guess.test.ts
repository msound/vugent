import { describe, expect, it } from 'vitest';
import { FOLDER_NAMES, guessRole } from './guess';

describe('guessRole', () => {
  it('reads the last part of the path, whatever its case', () => {
    expect(guessRole('internal/handlers')).toBe('entry');
    expect(guessRole('pkg/Services')).toBe('business');
    expect(guessRole('domain')).toBe('model');
    expect(guessRole('internal/store/sql')).toBeUndefined();
    expect(guessRole('internal/db')).toBe('storage');
    expect(guessRole('.')).toBeUndefined();
    expect(guessRole('apiary')).toBeUndefined();
  });

  it('lists each name once', () => {
    const names = Object.values(FOLDER_NAMES).flat();

    expect(new Set(names).size).toBe(names.length);
  });
});
