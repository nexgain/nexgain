// NexGain E-commerce: the profit on one order (the order page, Analytics, AI).
//   sale (ex GST) - refunds - product costs (landed) - shipping you paid
//   - packaging - payment & platform fees
// Ad spend and business expenses are counted in overall profit (part 7), not per order.

export type ProfitInput = {
  total: number;
  taxTotal: number;
  refundedTotal: number;
  costTotal: number;
  shippingCost: number;
  packagingCost: number;
  feesTotal: number;
  platformFees: number;
  items?: { unitCost: number | null; quantity: number; refunded: number; stockMode?: string }[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function orderProfit(o: ProfitInput, usesGst: boolean) {
  const sale = r2(usesGst ? o.total - o.taxTotal : o.total);
  // Refunds come off the sale (ex GST in the same proportion).
  const refunds = r2(o.total > 0 && usesGst ? o.refundedTotal * (sale / o.total) : o.refundedTotal);
  const goods = r2(o.costTotal);
  const shipping = r2(o.shippingCost);
  const packaging = r2(o.packagingCost);
  const fees = r2(o.feesTotal + o.platformFees);
  const profit = r2(sale - refunds - goods - shipping - packaging - fees);
  const net = sale - refunds;
  const margin = net > 0 ? Math.round((profit / net) * 1000) / 10 : 0;
  const missingCosts = (o.items ?? []).some((i) => i.quantity - i.refunded > 0 && i.unitCost == null && i.stockMode !== 'digital');
  return { sale, refunds, goods, shipping, packaging, fees, profit, margin, missingCosts };
}
