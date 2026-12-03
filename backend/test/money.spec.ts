import { MAX_MINOR, toMajor, toMinor } from '../src/common/money';

describe('money', () => {
  it.each([
    [20000, 2000000n],
    [0.1, 10n],
    [0.29, 29n], // 0.29 * 100 is 28.999999999999996 in floating point
    [1.15, 115n],
    [999999999999.99, 99999999999999n],
  ])('converts %p to minor units and back exactly', (major, minor) => {
    expect(toMinor(major)).toBe(minor);
    expect(toMajor(minor)).toBe(major);
  });

  it.each([1.234, 1e-7, 1e21, -1, NaN, Infinity])('rejects %p', (value) => {
    expect(toMinor(value)).toBeNull();
  });

  it('represents the maximum exactly', () => {
    expect(toMinor(toMajor(MAX_MINOR))).toBe(MAX_MINOR);
  });
});
