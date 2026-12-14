import { buildTsQuery } from './search-query';

describe('buildTsQuery', () => {
  it('joins words with & for a conjunction', () => {
    expect(buildTsQuery('canon camera')).toBe('canon & camera');
  });

  it('strips operators and punctuation so to_tsquery never throws', () => {
    expect(buildTsQuery('camera!!! (test)')).toBe('camera & test');
    expect(buildTsQuery('a & b | c')).toBe('a & b & c');
  });

  it('returns null when no searchable term remains', () => {
    expect(buildTsQuery('!!!')).toBeNull();
    expect(buildTsQuery('   ')).toBeNull();
    expect(buildTsQuery('()')).toBeNull();
  });

  it('keeps unicode letters (Bangla search terms survive)', () => {
    expect(buildTsQuery('ঢাকা বই')).toBe('ঢাকা & বই');
  });
});
