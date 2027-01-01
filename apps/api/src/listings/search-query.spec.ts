import { buildSearchTerms, buildTsQuery, escapeLikeTerm } from './search-query';

describe('buildTsQuery', () => {
  it('joins prefix terms with & so partial words match while typing', () => {
    expect(buildTsQuery('canon camera')).toBe('canon:* & camera:*');
  });

  it('strips operators and punctuation so to_tsquery never throws', () => {
    expect(buildTsQuery('camera!!! (test)')).toBe('camera:* & test:*');
    expect(buildTsQuery('a & b | c')).toBe('a:* & b:* & c:*');
  });

  it('returns null when no searchable term remains', () => {
    expect(buildTsQuery('!!!')).toBeNull();
    expect(buildTsQuery('   ')).toBeNull();
    expect(buildTsQuery('()')).toBeNull();
  });

  it('keeps unicode letters (Bangla search terms survive)', () => {
    expect(buildTsQuery('ঢাকা বই')).toBe('ঢাকা:* & বই:*');
  });
});

describe('buildSearchTerms', () => {
  it('keeps a single character so typing "k" already searches', () => {
    expect(buildSearchTerms('k')).toEqual(['k']);
    expect(buildTsQuery('k')).toBe('k:*');
  });

  it('keeps partial words for substring matching ("board" finds keyboard)', () => {
    expect(buildSearchTerms('board')).toEqual(['board']);
    expect(buildSearchTerms('key board')).toEqual(['key', 'board']);
  });
});

describe('escapeLikeTerm', () => {
  it('escapes LIKE wildcards so they match literally', () => {
    expect(escapeLikeTerm('100%_x\\y')).toBe('100\\%\\_x\\\\y');
    expect(escapeLikeTerm('keyboard')).toBe('keyboard');
  });
});
