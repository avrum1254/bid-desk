import type { AutoCost } from './logic';

// Amazon fees and average selling price per unit, read from Sellerboard for Nov 13 to Dec 12, 2026
// (Amazon.com, all sales, organic and ads). Referral is kept as a % so it follows the price.
// Storage is the monthly FBA storage (plus long-term storage) spread over units sold.
// For products with only a few sales, storage per unit would be misleading, so it is left out.
const FROM = 'Sellerboard, Nov 13 to Dec 12';
export const AUTO_COSTS: Record<string, AutoCost> = {
  B0GCBJNSPQ: { units: 125, price: 19.97, fba: 7.33, referralPct: 14.33, storage: 5.41, other: 0.08, cogs: 7.11, from: FROM },
  B075Y2LG8V: { units: 135, price: 16.78, fba: 3.73, referralPct: 14.77, storage: 0.04, other: 0, cogs: 2.55, from: FROM },
  B08YH5QNLC: { units: 17, price: 12.99, fba: 4.32, referralPct: 15.01, storage: 0.26, other: 0.05, cogs: 2.37, from: FROM },
  B0B6219NVB: { units: 3, price: 17.99, fba: 5.53, referralPct: 15.01, storage: 0, other: 0, cogs: 4.32, from: FROM },
  B075Y2NFDR: { units: 3, price: 12.99, fba: 4.64, referralPct: 15.01, storage: 0, other: 0, cogs: 2.16, from: FROM },
  B075Y2WD61: { units: 1, price: 19.0, fba: 3.59, referralPct: 15.0, storage: 0, other: 0, cogs: 5.07, from: FROM },
  B0BRJT8KSV: { units: 1, price: 9.99, fba: 4.21, referralPct: 15.02, storage: 0, other: 0, cogs: 3.76, from: FROM },
  B0BRJVHZ66: { units: 1, price: 9.99, fba: 4.59, referralPct: 15.02, storage: 0, other: 0, cogs: 3.34, from: FROM },
  B07612XDT8: { units: 1, price: 9.25, fba: 3.51, referralPct: 15.03, storage: 0, other: 0, cogs: 1.88, from: FROM },
};
