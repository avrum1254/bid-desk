import type { ProductInfo } from './logic';
import { AUTO_COSTS } from './fees';

// Known products in the Persik cloth and pads ad account.
// Margins here are starting points. Anything the user types in the app replaces them.
export const PRODUCTS: Record<string, ProductInfo> = {
  B075Y2LG8V: {
    name: 'Window & Glass Cloth',
    margin: 49,
    isDefault: false,
    source: 'Your "my cost" sheet in Drive lists this cloth at $15.99 with $2.55 product cost and $7.91 profit after Amazon fees, a 49% margin. Those numbers look older, so check them before you use them.',
  },
  B0GCBJNSPQ: {
    name: 'Swiffer pads',
    margin: -15.4,
    isDefault: true,
    source: 'From Sellerboard (all time, per unit): $19.99 price, $7.00 product cost, $15.17 Amazon fees ($7.33 FBA, $2.88 referral, $4.96 other), $0.79 promos, $0.11 refunds. That leaves about −$3.08 per unit before ads. The $4.96 in other fees may be storage, inbound or removal charges and is worth checking.',
  },
};

const NAMES: Record<string, string> = {
  B08YH5QNLC: 'Glass & multipurpose glove',
  B0B6219NVB: 'Dusting mitt, 2 pack',
  B075Y2NFDR: 'Dusting mitt',
  B075Y2WD61: 'Deep clean cloth',
  B0BRJT8KSV: 'Glass sponge, 2 pack',
  B0BRJVHZ66: 'Kitchen sponge, 2 pack',
  B07612XDT8: 'Glass sponge',
};

// Every known product, with its automatic price and Amazon fees attached.
export function productInfo(): Record<string, ProductInfo> {
  const out: Record<string, ProductInfo> = {};
  for (const [a, p] of Object.entries(PRODUCTS)) out[a] = { ...p };
  for (const [a, auto] of Object.entries(AUTO_COSTS)) {
    out[a] = out[a] ? { ...out[a], auto } : { name: NAMES[a] || a, margin: null, isDefault: false, source: '', auto };
  }
  return out;
}
