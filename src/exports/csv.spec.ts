import { istDateTime, rupees, toCsv } from './csv.js';

describe('toCsv', () => {
  it('starts with a BOM and uses CRLF', () => {
    const csv = toCsv(['a', 'b'], [[1, 'x']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe('﻿a,b\r\n1,x\r\n');
  });

  it('quotes commas, quotes and new lines', () => {
    expect(toCsv(['n'], [['Patil, Rahul "R"']])).toContain('"Patil, Rahul ""R"""');
  });

  it('neutralises formula injection', () => {
    const csv = toCsv(['name'], [['=HYPERLINK("http://evil")'], ['+91 98'], ['@SUM(A1)']]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain("'+91 98");
    expect(csv).toContain("'@SUM(A1)");
  });

  it('keeps negative amounts numeric (not treated as formulas)', () => {
    expect(toCsv(['net'], [[rupees(-30000)]])).toBe('﻿net\r\n-300\r\n');
  });

  it('formats money and India time', () => {
    expect(rupees(150050)).toBe(1500.5);
    expect(istDateTime(new Date('2026-11-28T15:34:00Z'))).toBe('28-11-2026 21:04');
  });
});
