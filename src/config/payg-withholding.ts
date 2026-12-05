// ATO PAYG withholding: "Statement of formulas for calculating amounts to be
// withheld" (Schedule 1, NAT 1004). ONE place for the numbers, one block per
// financial year. Each July: copy in the new year's coefficients from the ATO
// and add a block for the new year (financial year = the year it ends, e.g.
// 2027 = 1 July 2026 – 30 June 2027).
//
// The formula (weekly): y = a × x − b, where x = weekly earnings with the cents
// ignored plus 99 cents, and y is rounded to the nearest dollar.
// Fortnightly: work out the weekly amount on half the pay, then × 2.
//
// TODO(ATO): CONFIRM EVERY NUMBER BELOW against NAT 1004 for each year.
//   - 2025 and 2026 use the coefficients that started 1 July 2024 (stage 3 tax cuts).
//   - 2027 (from 1 July 2026, when the 16% rate fell to 15%): the ATO's new
//     coefficients must be copied in here. Until then NexGain uses the 2024
//     ones, which take out slightly MORE tax than needed (a few dollars a week
//     for incomes between about $19,000 and $45,000 a year).
//   - Study and training support loans (Schedule 8): extra withholding NOT added yet.
//   - Working holiday makers (Schedule 15): 15% up to $45,000 a year (higher
//     above that); NexGain uses 15% flat for now.
//   - Seniors / pensioners offsets, Medicare levy exemptions or reductions, and
//     tax offsets claimed on a withholding declaration aren't supported yet.

/** [weekly earnings less than, a, b]: the last row has Infinity. */
export type Coefficients = [number, number, number][];

export type PaygYear = {
  label: string;
  /** Scale 2: resident, claims the tax-free threshold. */
  scale2: Coefficients;
  /** Scale 1: resident, doesn't claim the tax-free threshold. */
  scale1: Coefficients;
  /** Scale 3: foreign resident. */
  scale3: Coefficients;
  /** No TFN given (scale 4): resident and foreign rates (cents ignored). */
  noTfnResident: number;
  noTfnForeign: number;
  /** Working holiday makers (Schedule 15, first band). */
  whmRate: number;
};

const FROM_JULY_2024: Omit<PaygYear, 'label'> = {
  scale2: [
    [361, 0, 0],
    [500, 0.16, 57.8462],
    [625, 0.26, 107.8462],
    [721, 0.18, 57.8462],
    [865, 0.189, 64.3365],
    [1282, 0.3227, 180.0385],
    [2596, 0.32, 176.5769],
    [3653, 0.39, 358.3077],
    [Infinity, 0.47, 650.6154],
  ],
  scale1: [
    [150, 0.16, 0.16],
    [371, 0.2117, 7.755],
    [515, 0.189, -0.6702],
    [932, 0.3227, 68.2367],
    [2246, 0.32, 65.7202],
    [3303, 0.39, 222.951],
    [Infinity, 0.47, 487.2587],
  ],
  scale3: [
    [2596, 0.3, 0.3],
    [3653, 0.37, 181.7308],
    [Infinity, 0.45, 474.0385],
  ],
  noTfnResident: 0.47,
  noTfnForeign: 0.45,
  whmRate: 0.15,
};

export const PAYG_YEARS: Record<number, PaygYear> = {
  2025: { label: 'ATO withholding formulas 2024–25', ...FROM_JULY_2024 },
  2026: { label: 'ATO withholding formulas 2025–26', ...FROM_JULY_2024 },
  // TODO(ATO): replace with the 2026–27 coefficients from NAT 1004.
  2027: { label: 'ATO withholding formulas (2024 coefficients: update for 2026–27)', ...FROM_JULY_2024 },
};

/** The table for a financial year (the newest one we have if it's missing). */
export function paygYear(fy: number): PaygYear {
  if (PAYG_YEARS[fy]) return PAYG_YEARS[fy];
  const years = Object.keys(PAYG_YEARS).map(Number).sort((a, b) => a - b);
  const newest = years.filter((y) => y <= fy).pop() ?? years[0];
  return PAYG_YEARS[newest];
}
