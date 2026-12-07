import { describe, expect, it } from 'vitest';
import { nextMonth, previousMonth } from '../views/dashboardData';

describe('Dashboard calendar months', () => {
  it('includes the last day of the prior calendar month even early in the current month', () => {
    expect(previousMonth('2026-12-06')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });

  it('handles the year boundary and leap years', () => {
    expect(previousMonth('2026-01-01')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(previousMonth('2024-03-01')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('keeps estimated payments inside the destination month', () => {
    expect(nextMonth('2026-01-01', 31)).toBe('2026-02-28');
    expect(nextMonth('2026-12-01', 31)).toBe('2027-01-31');
  });
});
