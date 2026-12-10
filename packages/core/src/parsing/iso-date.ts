const SHAPE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * True only for real calendar dates in strict ASCII `YYYY-MM-DD` form, with
 * year in the range 0001-9999.
 */
export function isIsoDate(value: string): boolean {
  if (!SHAPE.test(value)) return false;

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));

  if (year < 1) return false;
  if (month < 1 || month > 12) return false;

  const monthLength =
    month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
  return day >= 1 && day <= monthLength;
}
