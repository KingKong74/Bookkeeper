import { describe, it, expect } from 'vitest';
import { buildPeriods, columnLabel, presetRanges, presetLabel, addMonths, figure, accountName, normaliseCompare, compareOptions, fyStartOf, balanceDates, statementAmount } from '../views/Reports/reportPeriods';

describe('buildPeriods', () => {
  it('compares a financial year with the years before it', () => {
    const cols = buildPeriods('2025-07-01', '2026-06-30', 'year-2');
    expect(cols.map(c => [c.from, c.to, c.label])).toEqual([
      ['2025-07-01', '2026-06-30', '2026'],
      ['2024-07-01', '2025-06-30', '2025'],
      ['2023-07-01', '2024-06-30', '2024'],
    ]);
  });
  it('steps whole months back by the same number of months, keeping month ends', () => {
    const cols = buildPeriods('2026-01-01', '2026-03-31', 'period-2');
    expect(cols.map(c => [c.from, c.to])).toEqual([['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31'], ['2025-07-01', '2025-09-30']]);
    expect(buildPeriods('2026-03-01', '2026-03-31', 'period-1')[1]).toMatchObject({ from: '2026-02-01', to: '2026-02-28', label: 'Feb 2026' });
  });
  it('steps odd ranges back by their length in days', () => {
    expect(buildPeriods('2026-03-05', '2026-03-14', 'period-1')[1]).toMatchObject({ from: '2026-02-23', to: '2026-03-04' });
  });
  it('shows a single column with no comparison and maps old settings', () => {
    expect(buildPeriods('2025-07-01', '2026-06-30', 'none')).toHaveLength(1);
    expect(normaliseCompare('prior')).toBe('period-1');
    expect(normaliseCompare('year')).toBe('year-1');
    expect(normaliseCompare('ytd')).toBe('none');
  });
});

describe('dates', () => {
  it('labels columns', () => {
    expect(columnLabel('2026-04-01', '2026-06-30')).toBe('Apr–Jun 2026');
    expect(columnLabel('2025-11-01', '2026-01-31')).toBe('Nov 2025–Jan 2026');
    expect(columnLabel('2026-03-05', '2026-03-14')).toBe('5 Mar 2026 – 14 Mar 2026');
  });
  it('handles month ends and leap years', () => {
    expect(addMonths('2024-02-29', -12)).toBe('2023-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', 1)).toBe('2026-02-15');
  });
  it('names presets relative to today', () => {
    const today = new Date(2026, 11, 4);
    const byId = Object.fromEntries(presetRanges(today).map(p => [p.id, p]));
    expect(byId['last-fy']).toMatchObject({ from: '2025-07-01', to: '2026-06-30' });
    expect(byId['this-fy']).toMatchObject({ from: '2026-07-01', to: '2027-06-30' });
    expect(byId['last-quarter']).toMatchObject({ from: '2026-07-01', to: '2026-09-30' });
    expect(byId['last-month']).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(presetLabel('2025-07-01', '2026-06-30', today)).toBe('Last financial year');
    expect(presetLabel('2025-07-02', '2026-06-30', today)).toBe('Custom');
    expect(fyStartOf('2026-06-30')).toBe('2025-07-01');
    expect(fyStartOf('2026-07-01')).toBe('2026-07-01');
  });
});

describe('figure', () => {
  it('formats like the printed reports', () => {
    expect(figure(8194161)).toBe('8,194,161.00');
    expect(figure(-764.79)).toBe('(764.79)');
    expect(figure(0)).toBe('-');
    expect(figure(null)).toBe('-');
  });
});

describe('sections', () => {
  it('names sub-accounts after their parent', () => {
    const catMap = { p: { id: 'p', l: 'Motor Vehicles' }, c: { id: 'c', l: 'Registration & Insurance', parent_id: 'p' } };
    expect(accountName(catMap.c, catMap)).toBe('Motor Vehicles - Registration & Insurance');
    expect(accountName(catMap.p, catMap)).toBe('Motor Vehicles');
  });
});

describe('Compare with: one unit per range', () => {
  it('offers years for a 12-month range, quarters for a quarter, months for a month, else periods', () => {
    expect(compareOptions('2025-07-01', '2026-06-30').map(o => o[1])).toEqual(['None', 'Compare with 1 year', 'Compare with 2 years', 'Compare with 3 years']);
    expect(compareOptions('2026-01-01', '2026-03-31')[2]).toEqual(['period-2', 'Compare with 2 quarters']);
    expect(compareOptions('2026-03-01', '2026-03-31')[1]).toEqual(['period-1', 'Compare with 1 month']);
    expect(compareOptions('2026-03-05', '2026-03-20')[3]).toEqual(['period-3', 'Compare with 3 periods']);
  });
  it('keeps the count when the unit changes', () => {
    expect(normaliseCompare('period-2', '2025-07-01', '2026-06-30')).toBe('year-2');
    expect(normaliseCompare('year-3', '2026-01-01', '2026-03-31')).toBe('period-3');
    expect(normaliseCompare('none', '2026-01-01', '2026-03-31')).toBe('none');
  });
  it('steps a quarter back by quarters', () => {
    expect(buildPeriods('2026-01-01', '2026-03-31', 'year-2').map(p => p.from)).toEqual(['2026-01-01', '2025-10-01', '2025-07-01']);
  });
});

describe('Studio statement figures and balance sheet snapshots', () => {
  it('compares with Australian financial year ends and completed quarters', () => {
    expect(balanceDates('2026-02-10', 'financial-year', 2)).toEqual(['2026-02-10', '2025-06-30', '2024-06-30']);
    expect(balanceDates('2026-12-02', 'quarter', 2)).toEqual(['2026-12-02', '2026-09-30', '2026-06-30']);
  });

  it('keeps month-end comparisons through a leap year', () => {
    expect(balanceDates('2024-03-12', 'month', 4)).toEqual([
      '2024-03-12', '2024-02-29', '2024-01-31', '2023-12-31', '2023-11-30',
    ]);
  });

  it('uses a true minus sign and keeps zero visible', () => {
    expect(statementAmount(-1200.5, true)).toBe('−$1,200.50');
    expect(statementAmount(0)).toBe('0.00');
  });
});
