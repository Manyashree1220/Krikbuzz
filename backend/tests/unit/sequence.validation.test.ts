import { ballsSinceQuerySchema } from '../../src/modules/balls/balls.schemas';
import { assertStrictlyIncreasingSequence } from '../../src/modules/balls/scoring.service';
import { isValidNonNegativeIntString, parseNonNegativeInt } from '../../src/shared/types';

describe('Sequence Validation — Unit Tests', () => {
  describe('assertStrictlyIncreasingSequence', () => {
    it('accepts strictly increasing integer sequences', () => {
      expect(() => assertStrictlyIncreasingSequence(0, 1)).not.toThrow();
      expect(() => assertStrictlyIncreasingSequence(5, 6)).not.toThrow();
      expect(() => assertStrictlyIncreasingSequence(10, 25)).not.toThrow();
    });

    it('rejects duplicate, decreasing, negative, or floating-point sequences', () => {
      expect(() => assertStrictlyIncreasingSequence(5, 5)).toThrow();
      expect(() => assertStrictlyIncreasingSequence(10, 9)).toThrow();
      expect(() => assertStrictlyIncreasingSequence(-1, 0)).toThrow();
      expect(() => assertStrictlyIncreasingSequence(1, 1.5)).toThrow();
    });
  });

  describe('parseNonNegativeInt & isValidNonNegativeIntString', () => {
    it('accepts valid non-negative integer inputs', () => {
      expect(isValidNonNegativeIntString('0')).toBe(true);
      expect(isValidNonNegativeIntString('42')).toBe(true);
      expect(parseNonNegativeInt('0')).toBe(0);
      expect(parseNonNegativeInt('123')).toBe(123);
      expect(parseNonNegativeInt(7)).toBe(7);
    });

    it('rejects negative, fractional, leading-zero, and non-numeric inputs', () => {
      expect(isValidNonNegativeIntString('-1')).toBe(false);
      expect(isValidNonNegativeIntString('1.5')).toBe(false);
      expect(isValidNonNegativeIntString('01')).toBe(false);
      expect(isValidNonNegativeIntString('abc')).toBe(false);
      expect(isValidNonNegativeIntString('')).toBe(false);
      expect(parseNonNegativeInt('-5')).toBeNull();
      expect(parseNonNegativeInt('foo')).toBeNull();
      expect(parseNonNegativeInt(NaN)).toBeNull();
    });
  });

  describe('ballsSinceQuerySchema', () => {
    it('defaults omitted since to 0', () => {
      expect(ballsSinceQuerySchema.parse({})).toEqual({ since: 0 });
    });

    it('parses valid since query string to number', () => {
      expect(ballsSinceQuerySchema.parse({ since: '15' })).toEqual({ since: 15 });
    });

    it('rejects invalid since query strings', () => {
      expect(() => ballsSinceQuerySchema.parse({ since: '-2' })).toThrow();
      expect(() => ballsSinceQuerySchema.parse({ since: 'abc' })).toThrow();
      expect(() => ballsSinceQuerySchema.parse({ since: '3.14' })).toThrow();
    });
  });
});
