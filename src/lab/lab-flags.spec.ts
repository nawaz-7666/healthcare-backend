import { autoFlag, formatRange, orderStatusFrom } from './lab-flags.js';

describe('autoFlag', () => {
  it('flags numeric values against the range', () => {
    expect(autoFlag('11.2', 12, 17)).toBe('LOW');
    expect(autoFlag('13.4', 12, 17)).toBe('NORMAL');
    expect(autoFlag('250', null, 200)).toBe('HIGH');
    expect(autoFlag('1,20,000', 150000, 450000)).toBe('LOW');
  });
  it('leaves text results for the technician', () => {
    expect(autoFlag('Positive', null, null)).toBe('NORMAL');
  });
});

describe('formatRange', () => {
  it('prints ranges', () => {
    expect(formatRange({ refLow: 12, refHigh: 17, referenceText: null })).toBe('12 - 17');
    expect(formatRange({ refLow: null, refHigh: 200, referenceText: null })).toBe('< 200');
    expect(formatRange({ refLow: 40, refHigh: null, referenceText: null })).toBe('> 40');
    expect(formatRange({ refLow: null, refHigh: null, referenceText: 'Negative' })).toBe('Negative');
  });
});

describe('orderStatusFrom', () => {
  it('derives the order status from its tests', () => {
    expect(orderStatusFrom(['ORDERED', 'ORDERED'])).toBe('ORDERED');
    expect(orderStatusFrom(['SAMPLE_COLLECTED', 'SAMPLE_COLLECTED'])).toBe('SAMPLE_COLLECTED');
    expect(orderStatusFrom(['COMPLETED', 'SAMPLE_COLLECTED'])).toBe('IN_PROGRESS');
    expect(orderStatusFrom(['COMPLETED', 'CANCELLED'])).toBe('COMPLETED');
    expect(orderStatusFrom(['CANCELLED'])).toBe('CANCELLED');
  });
});
