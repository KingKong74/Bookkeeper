import { describe, it, expect } from 'vitest';
import { nextSubCode, codeTaken } from '../utils/accountCodes';

const cats = [
  { id: 'a', code: '820', l: 'Motor', t: 'expense' },
  { id: 'b', code: '820/001', parent_id: 'a', l: 'Fuel', t: 'expense' },
  { id: 'c', code: '820/004', parent_id: 'a', l: 'Rego', t: 'expense' },
  { id: 'd', code: '830', l: 'Office', t: 'expense' },
];

describe('nextSubCode', () => {
  it('follows the highest existing sub-account', () => expect(nextSubCode(cats, cats[0])).toBe('820/005'));
  it('starts at 001 for a parent with none', () => expect(nextSubCode(cats, cats[3])).toBe('830/001'));
  it('is empty for a parent without a code', () => expect(nextSubCode(cats, { id: 'x' })).toBe(''));
});

describe('codeTaken', () => {
  it('spots a code in use, ignoring case and spaces', () => {
    expect(codeTaken(cats, ' 820/001 ')).toBe(true);
    expect(codeTaken(cats, '820/002')).toBe(false);
    expect(codeTaken(cats, '')).toBe(false);
  });
});
