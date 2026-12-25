import { describe, expect, it } from 'vitest';
import { errorMessage } from '../format';

const fromMain = (error: string) => new Error(`Error invoking remote method 'habits:create': ${error}`);

describe('errorMessage', () => {
  it('keeps only what went wrong', () => {
    expect(errorMessage(fromMain('ValidationError: Name is required'))).toBe('Name is required');
    expect(errorMessage('Something else')).toBe('Something else');
  });

  it('puts database and Windows errors in plain words', () => {
    expect(errorMessage(fromMain('SqliteError: database or disk is full'))).toContain('no space left');
    expect(errorMessage(fromMain('SqliteError: database is locked'))).toContain('Another program');
    expect(errorMessage(fromMain('SqliteError: attempt to write a readonly database'))).toContain('Windows didn’t allow');
    expect(errorMessage(fromMain("Error: EPERM: operation not permitted, open 'C:\\x.json'"))).toContain('Windows didn’t allow');
    expect(errorMessage(fromMain('Error: ENOENT: no such file or directory'))).toContain('folder isn’t there');
    expect(errorMessage(fromMain('SqliteError: database disk image is malformed'))).toContain('can’t be read');
  });
});
