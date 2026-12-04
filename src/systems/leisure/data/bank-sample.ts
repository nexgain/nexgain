// NexGain Entertainment & Leisure: SAMPLE data for the Transactions page
// preview, made to look like a real bowling and arcade venue. Shown only when
// the owner taps "Preview with sample data", kept in the app's memory and never
// saved. Same shape as Hospitality's sample (the same money-in engine reads it).
//
//   * Recorded sales for every day of the last five weeks, and the card
//     machine payout the day after each one (fees taken out).
//   * A weekly online ticket payout, a cash deposit, prize and drink stock,
//     machine repairs, wages, rent, power, insurance and an equipment lease.
//   * Party and corporate invoices: one paid, two unpaid $1,000 ones, one
//     overdue, and one with a deposit, so the preview asks the same questions
//     as a real account would.
import type { BankAccount, BankTransaction } from '@/data/bank';
import type { SalesDoc } from '@/data/invoices';
import type { HospitalitySample } from '@/systems/hospitality/data/bank-sample';

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A typical day's sales by weekday (Sunday first): busy weekends, quiet early week. */
const DAY_SALES = [3820, 1460, 1214, 1380, 1650, 3240, 4410];
const FEE = 0.019;

export function buildLeisureSample(now = new Date()): HospitalitySample {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const ago = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
  const account: BankAccount = { id: 'sample-account', name: 'Venue Everyday', institution: 'Sample Bank', maskedNumber: '•••• 7531', balance: 42_615.8, currency: 'AUD' };
  let n = 0;
  const txn = (date: Date, amount: number, description: string, merchant: string | null = null, extra: Partial<BankTransaction> = {}): BankTransaction => ({
    id: `sample-leisure-${++n}`,
    accountId: account.id,
    date: key(date),
    description,
    amount,
    merchant,
    category: 'Other',
    categorySource: 'auto',
    bankCategory: null,
    confidence: null,
    categoryMethod: null,
    jobId: null,
    invoiceId: null,
    invoiceMatchedBy: null,
    categoryReviewDone: false,
    jobReviewDone: false,
    invoiceReviewDone: false,
    ...extra,
  });

  const daySales = new Map<string, number>();
  const list: BankTransaction[] = [];
  for (let d = 35; d >= 1; d--) {
    const day = ago(d);
    const sales = d === 2 ? 1214 : Math.round(DAY_SALES[day.getDay()] * (1 + ((d * 7) % 11) / 100 - 0.05));
    daySales.set(key(day), sales);
    if (d === 9) continue; // one missing payout
    const payout = d === 2 ? 1191 : Math.round(sales * (1 - FEE) * 100) / 100;
    list.push(txn(ago(d - 1), payout, d === 16 ? 'EFTPOS SETTLEMENT 0099 MERCHANT' : 'TYRO PAYMENTS SETTLEMENT', d === 16 ? 'Bank EFTPOS' : 'Tyro'));
  }

  // Online ticket payouts and a cash deposit.
  for (const d of [3, 10, 17, 24, 31]) list.push(txn(ago(d), 540 + ((d * 13) % 120), 'STRIPE PAYOUT ONLINE TICKETS', 'Stripe'));
  list.push(txn(ago(6), 1280, 'CASH DEPOSIT BRANCH 112', null));

  // Stock, prizes and repairs.
  for (const d of [2, 9, 16, 23, 30]) list.push(txn(ago(d), -(610 + ((d * 17) % 140)), 'CARLTON UNITED BREWERIES', 'Carlton United'));
  for (const d of [5, 19, 33]) list.push(txn(ago(d), -(880 + d * 3), 'PRIZE WAREHOUSE AUSTRALIA', 'Prize Warehouse'));
  list.push(
    txn(ago(7), -264.0, 'COCA-COLA EUROPACIFIC', 'Coca-Cola'),
    txn(ago(11), -1450.0, 'BRUNSWICK BOWLING SERVICE CALL', 'Brunswick Bowling'),
    txn(ago(18), -395.0, 'ARCADE MACHINE REPAIRS QLD', null),
    txn(ago(26), -89.9, 'BUNNINGS 6342 NEWSTEAD', 'Bunnings'),
    // NexGain can't tell what this was: "What was it for?"
    txn(ago(5), -220, 'PAYMENT TO J NGUYEN 4471', null),
  );

  // Wages (weekly), rent, power, insurance, a lease.
  for (const d of [1, 8, 15, 22, 29]) list.push(txn(ago(d), -(9180 + ((d * 31) % 600)), 'PAYROLL WAGES WEEKLY', null));
  list.push(
    txn(ago(10), -11_500, 'RENT - BAYSIDE PROPERTY GROUP', null),
    txn(ago(13), -2184.2, 'ORIGIN ENERGY 8812 ELECTRICITY', 'Origin Energy'),
    txn(ago(17), -1260.0, 'QBE INSURANCE PUBLIC LIABILITY', 'QBE'),
    txn(ago(20), -740.0, 'SILVER CHEF EQUIPMENT LEASE', 'Silver Chef'),
    txn(ago(21), -129.0, 'TELSTRA BUSINESS', 'Telstra'),
  );

  // Party and corporate invoices, all with GST.
  const line = (description: string, qty: number, priceIncGst: number) => ({
    id: `line-${description}`,
    description,
    qty,
    rate: Math.round((priceIncGst / 1.1) * 10000) / 10000,
  });
  const doc = (id: string, number: string, status: SalesDoc['status'], name: string, business: string, items: SalesDoc['items'], createdDay: number, dueDay: number, extra: Partial<SalesDoc> = {}): SalesDoc => ({
    id,
    kind: 'invoice',
    number,
    status,
    client: { name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: '', address: '', business },
    jobType: null,
    jobDate: null,
    description: '',
    items,
    dueDate: key(ago(dueDay)),
    paymentReference: number,
    gstRate: 0.1,
    createdAt: ago(createdDay).toISOString(),
    hospitality: { deposit: null, depositPaid: false, depositPaidAt: null, paidMethod: null },
    ...extra,
  });
  const invoices: SalesDoc[] = [
    doc('sample-inv-0001', 'INV-0001', 'Paid', 'Jane Lee', '', [line('Kids party package, 20 guests', 20, 50)], 28, 21, {
      paidAt: ago(16).toISOString(),
      description: 'Zara’s 8th birthday party',
      hospitality: { deposit: null, depositPaid: false, depositPaidAt: null, paidMethod: 'Bank transfer' },
    }),
    doc('sample-inv-0002', 'INV-0002', 'Pending', 'Sam Smith', 'Smith Co', [line('Corporate bowling night', 20, 50)], 9, -3, { description: 'Smith Co end of year' }),
    doc('sample-inv-0003', 'INV-0003', 'Pending', 'Mia Brown', 'Brown Family', [line('Group package, 40 guests', 40, 25)], 7, -5, { description: '21st birthday, Sat night' }),
    doc('sample-inv-0004', 'INV-0004', 'Pending', 'Leo Chen', 'Chen Dental', [line('Team building, 9 guests', 9, 50)], 25, 11),
    doc('sample-inv-0005', 'INV-0005', 'Pending', 'Ava Wilson', 'Wilson Events', [line('Exclusive venue hire', 1, 1800), line('Arcade cards', 60, 10)], 4, -20, {
      description: 'School end of year event',
      hospitality: { deposit: 600, depositPaid: false, depositPaidAt: null, paidMethod: null },
    }),
  ];

  list.push(
    txn(ago(16), 1000, 'DIRECT CREDIT J LEE PAYMENT', null, {
      category: 'Catering & functions',
      categorySource: 'owner',
      categoryMethod: 'owner',
      confidence: 1,
      categoryReviewDone: true,
      invoiceId: 'sample-inv-0001',
      invoiceMatchedBy: 'owner',
      invoiceReviewDone: true,
    }),
    txn(ago(0), 1000, 'DIRECT CREDIT 448812 PAYMENT', null),
    txn(ago(1), 600, 'OSKO PAYMENT WILSON EVENTS DEPOSIT', null),
    txn(ago(3), 500, 'DIRECT DEBIT 087123 M PATEL', null),
  );

  return { accounts: [account], transactions: list.sort((a, b) => b.date.localeCompare(a.date)), daySales, invoices };
}
