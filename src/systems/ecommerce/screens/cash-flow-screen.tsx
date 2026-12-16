// NexGain E-commerce: Cash Flow (Money › Cash Flow).
//   Forecast: the next 8 weeks: money in (average week of sales after fees)
//     and out (average spending + supplier payments due, software renewals,
//     loan repayments), from today's bank balance; tight weeks in red.
//   Budget: this month's budget per category vs what was actually spent.
//   Break-even: the sales a month needs to cover fixed costs.
//   Software: subscriptions the business pays for, renewal reminders.
//   Loans: stock loans and other loans, repayments, what's left.
//   Tax: GST / VAT / sales tax registrations and overseas sales per country.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { businessStore } from '@/data/business';
import { EXPENSE_CATEGORIES } from '@/data/finance';
import { formatMoney } from '@/data/payroll';
import { supabase } from '@/lib/supabase';

import { BarRow } from '../components/ec-chart';
import { Chips, InfoRow, NumberField } from '../components/ec-form';
import { ecStyles as s, Hero, Pills, Tile, Tiles } from '../components/ec-ui';
import {
  blankLoan,
  blankSoftware,
  budgets as budgetRecords,
  LOAN_KIND_LABEL,
  loanLeft,
  loanPayments,
  loanPerMonth,
  loans,
  saveBudget,
  software,
  taxRegistrations,
  type Budget,
  type Loan,
  type LoanFrequency,
  type LoanKind,
  type LoanPayment,
  type Software,
  type TaxRegistration,
} from '../data/money';
import { usePurchasing } from '../data/purchasing';
import { breakEven, budgetVsActual, cashForecast, customerMetrics, dayKey, overseasSales, perMonth, periodRange, repeatDates, TAX_GUIDE, weeklyAverages, type Billing, type CashItem, type RData } from '../data/reports';
import { useReportData } from '../data/use-report';

type Tab = 'forecast' | 'budget' | 'breakeven' | 'software' | 'loans' | 'tax';
const TABS: { id: Tab; label: string }[] = [
  { id: 'forecast', label: 'Forecast' },
  { id: 'budget', label: 'Budget' },
  { id: 'breakeven', label: 'Break-even' },
  { id: 'software', label: 'Software' },
  { id: 'loans', label: 'Loans' },
  { id: 'tax', label: 'Tax' },
];
const money = (n: number) => formatMoney(n, { cents: false });
const isDate = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);

function useList<T>(load: () => Promise<T[]>) {
  const [list, setList] = useState<T[] | null>(null);
  const reload = useCallback(() => {
    load().then(setList);
  }, [load]);
  useFocusEffect(reload);
  return [list, reload] as const;
}
const loadSoftware = () => software.load();
const loadLoans = () => loans.load();
const loadPayments = () => loanPayments.load();

export function EcommerceCashFlowScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'forecast');
  const [since] = useState(() => periodRange('90d').from);
  const { data, error } = useReportData(since < periodRange('year').from ? since : periodRange('year').from);
  const [soft, reloadSoft] = useList(loadSoftware);
  const [loanList, reloadLoans] = useList(loadLoans);
  const [paid, reloadPaid] = useList(loadPayments);
  return (
    <OwnerScreen>
      <PageHeader title="Cash Flow" subtitle="Money coming in and going out." onBack={() => goBack('/ecommerce/money' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      {!data || !soft || !loanList || !paid ? (
        error ? null : <ActivityIndicator color={C.accent} />
      ) : (
        <>
          {tab === 'forecast' ? <Forecast data={data} soft={soft} loanList={loanList} /> : null}
          {tab === 'budget' ? <BudgetTab data={data} /> : null}
          {tab === 'breakeven' ? <BreakEven data={data} soft={soft} loanList={loanList} /> : null}
          {tab === 'software' ? <SoftwareTab list={soft} reload={reloadSoft} /> : null}
          {tab === 'loans' ? (
            <LoansTab
              list={loanList}
              paid={paid}
              reload={() => {
                reloadLoans();
                reloadPaid();
              }}
            />
          ) : null}
          {tab === 'tax' ? <TaxTab data={data} /> : null}
        </>
      )}
    </OwnerScreen>
  );
}

function Forecast({ data, soft, loanList }: { data: RData; soft: Software[]; loanList: Loan[] }) {
  const purchasing = usePurchasing();
  const [today] = useState(() => dayKey(new Date()));
  const [bank, setBank] = useState<number | null>(null);
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => {
    const biz = businessStore.get()?.id;
    if (!biz) return;
    supabase
      .from('bank_accounts')
      .select('balance')
      .eq('business_id', biz)
      .then(({ data: rows }) => {
        const total = (rows ?? []).reduce((t, r) => t + (Number((r as { balance: number | null }).balance) || 0), 0);
        setBank(rows && rows.length ? total : null);
      });
  }, []);
  const until = (() => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() + 56);
    return dayKey(d);
  })();
  const bills: CashItem[] = [
    ...purchasing.orders.flatMap((po) =>
      po.payments
        .filter((p) => !p.paidAt && p.dueDate && p.dueDate <= until)
        .map((p) => ({ date: p.dueDate! < today ? today : p.dueDate!, label: `${po.number} ${p.kind}`, amount: p.amount * (po.fxRate || 1) })),
    ),
    ...soft.filter((x) => x.active && x.nextRenewal).flatMap((x) => repeatDates(x.nextRenewal!, x.billing, until, today).map((date) => ({ date, label: x.name, amount: x.cost }))),
    ...loanList
      .filter((l) => !l.closed && l.nextDue && l.frequency !== 'percent_of_sales')
      .flatMap((l) => repeatDates(l.nextDue!, l.frequency as Billing, until, today).map((date) => ({ date, label: `${l.lender} repayment`, amount: l.repayment }))),
  ];
  const avg = weeklyAverages(data, today);
  // Loans taken as a % of sales come out of the money in.
  const pctOfSales = loanList.filter((l) => !l.closed && l.frequency === 'percent_of_sales').reduce((t, l) => t + (l.percentOfSales ?? 0), 0);
  const opening = start ?? bank ?? 0;
  const weeks = cashForecast({ start: opening, today, weeks: 8, weeklyIn: avg.weeklyIn * (1 - pctOfSales / 100), weeklyOut: avg.weeklyOut, bills });
  const low = weeks.find((w) => w.balance < 0);
  const max = Math.max(1, ...weeks.map((w) => Math.abs(w.balance)));
  return (
    <>
      <Hero label="Cash in 8 weeks (estimate)" value={money(weeks[weeks.length - 1]?.balance ?? opening)} sub={low ? `Tight from the week of ${low.from}` : 'No tight weeks ahead'} />
      <Card title="Starting point">
        <NumberField label="Cash in the bank today" value={start ?? bank} onChange={setStart} hint={bank != null ? 'From your connected bank account(s). Change it if it’s not right.' : 'Connect your bank in Transactions, or type it in.'} />
        <InfoRow label="Sales in each week (average, after fees)" value={money(avg.weeklyIn)} />
        {pctOfSales ? <InfoRow label="Less loan repayments taken from sales" value={`${pctOfSales}%`} /> : null}
        <InfoRow label="Spending each week (shipping, packaging, ads, expenses)" value={money(avg.weeklyOut)} />
      </Card>
      <Card title="Week by week">
        {weeks.map((w) => (
          <BarRow
            key={w.from}
            label={`Week of ${w.from.slice(5)}`}
            value={w.balance}
            max={max}
            text={money(w.balance)}
            sub={`In ${money(w.moneyIn)} · out ${money(w.moneyOut)}${w.bills.length ? ` (incl. ${w.bills.map((b) => b.label).join(', ')})` : ''}`}
          />
        ))}
        <Text style={s.small}>An estimate from the last 8 weeks. Supplier payments come from your purchase orders’ payment dates; software and loans from those tabs.</Text>
      </Card>
      {low ? (
        <Card title="Before reordering stock">
          <Text style={s.body}>Cash goes below zero in the week of {low.from}. Move supplier payment dates, smaller reorders, or pause ads before then.</Text>
        </Card>
      ) : (
        <Card title="How much stock can I afford?">
          <Text style={s.body}>About {money(Math.max(0, Math.min(...weeks.map((w) => w.balance))))} could go on stock without any week going below zero.</Text>
        </Card>
      )}
    </>
  );
}

function BudgetTab({ data }: { data: RData }) {
  const [month, setMonth] = useState(() => `${dayKey(new Date()).slice(0, 7)}-01`);
  const [list, setList] = useState<Budget[] | null>(null);
  const [draft, setDraft] = useState<Record<string, number | null>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    budgetRecords.load((q) => q.eq('month', month)).then((b) => {
      setList(b);
      setDraft({});
    });
  }, [month]);
  useFocusEffect(reload);
  const rows = budgetVsActual(month, list ?? [], data);
  const cats = [...new Set([...EXPENSE_CATEGORIES, ...rows.map((r) => r.category)])];
  const shift = (n: number) => {
    const d = new Date(`${month}T12:00:00`);
    d.setMonth(d.getMonth() + n);
    setMonth(`${dayKey(d).slice(0, 7)}-01`);
  };
  const totalB = rows.reduce((t, r) => t + r.budget, 0);
  const totalS = rows.reduce((t, r) => t + r.spent, 0);
  return (
    <>
      <View style={s.row}>
        <Button label="‹" variant="secondary" onPress={() => shift(-1)} />
        <Text style={[s.section, s.flex, { textAlign: 'center' }]}>{new Date(`${month}T12:00:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</Text>
        <Button label="›" variant="secondary" onPress={() => shift(1)} />
      </View>
      <Tiles columns={2}>
        <Tile label="Budget" value={money(totalB)} />
        <Tile label="Spent" value={money(totalS)} warn={totalB > 0 && totalS > totalB} />
      </Tiles>
      <Card title="Per category">
        {cats.map((c) => {
          const r = rows.find((x) => x.category === c) ?? { category: c, budget: 0, spent: 0, left: 0, over: false };
          return (
            <View key={c} style={{ gap: 4 }}>
              <BarRow label={c} value={r.over ? -r.spent : r.spent} max={Math.max(r.budget, r.spent, 1)} text={`${money(r.spent)} of ${r.budget ? money(r.budget) : '—'}`} sub={r.over ? `Over by ${money(-r.left)}` : r.budget ? `${money(r.left)} left` : undefined} />
              <NumberField label={`${c} budget`} value={c in draft ? draft[c] : r.budget || null} onChange={(n) => setDraft({ ...draft, [c]: n })} />
            </View>
          );
        })}
        {Object.keys(draft).length ? (
          <Button
            label="Save budgets"
            onPress={async () => {
              for (const [category, amount] of Object.entries(draft)) {
                const e = await saveBudget({ month, category, amount: amount ?? 0 });
                if (e) return setMsg(e);
              }
              setMsg(null);
              reload();
            }}
          />
        ) : null}
        <Text style={s.small}>“Spent” is from Expenses (Advertising includes your Meta ad spend).</Text>
        {msg ? <Text style={s.danger}>{msg}</Text> : null}
      </Card>
    </>
  );
}

function BreakEven({ data, soft, loanList }: { data: RData; soft: Software[]; loanList: Loan[] }) {
  const [today] = useState(() => dayKey(new Date()));
  const r = periodRange('90d');
  const months = 3;
  const other = data.expenses.filter((e) => e.source !== 'ads' && e.date >= r.from && e.category !== 'Software & subscriptions').reduce((t, e) => t + e.amount, 0) / months;
  const ads = data.ads.filter((a) => a.day >= r.from).reduce((t, a) => t + a.spend, 0) / months;
  const softM = soft.filter((x) => x.active).reduce((t, x) => t + perMonth(x.cost, x.billing), 0);
  const loanM = loanList.reduce((t, l) => t + loanPerMonth(l), 0);
  const [extra, setExtra] = useState<number | null>(null);
  const fixed = other + ads + softM + loanM + (extra ?? 0);
  const margin = weeklyAverages(data, today).grossMargin;
  const aov = customerMetrics(data, r).averageOrder;
  // Contribution: what's left of each sale after product costs, shipping, packaging and fees.
  const t = data.orders.filter((o) => o.placedAt.slice(0, 10) >= r.from);
  const net = t.reduce((x, o) => x + o.total - o.refunded - (data.usesGst ? o.tax : 0), 0);
  const left = t.reduce((x, o) => x + o.total - o.refunded - (data.usesGst ? o.tax : 0) - o.cost - o.shippingCost - o.packaging - o.fees, 0);
  const contribution = net > 0 ? left / net : margin;
  const be = breakEven(fixed, contribution, aov);
  const thisMonth = data.orders.filter((o) => o.placedAt.slice(0, 7) === today.slice(0, 7)).reduce((x, o) => x + o.total - o.refunded - (data.usesGst ? o.tax : 0), 0);
  return (
    <>
      <Hero label="Break-even sales each month" value={be ? money(be.sales) : '—'} sub={be?.orders ? `About ${be.orders} orders at ${formatMoney(aov)} each` : 'Needs a few weeks of sales with product costs'} />
      <Card title="Fixed costs each month">
        <InfoRow label="Expenses (average, last 3 months)" value={money(other)} />
        <InfoRow label="Ad spend (average)" value={money(ads)} />
        <InfoRow label="Software & subscriptions" value={money(softM)} />
        <InfoRow label="Loan repayments" value={money(loanM)} />
        <NumberField label="Anything else each month (e.g. your own pay)" value={extra} onChange={setExtra} />
        <InfoRow label="Total" value={money(fixed)} strong />
      </Card>
      <Card title="Each sale">
        <InfoRow label="Left after product costs, shipping, packaging & fees" value={contribution != null ? `${Math.round(contribution * 100)}c in the dollar` : '—'} />
        <InfoRow label="Sales so far this month" value={money(thisMonth)} tone={be && thisMonth >= be.sales ? 'good' : undefined} />
        {be ? <BarRow label="Toward break-even this month" value={Math.min(thisMonth, be.sales)} max={be.sales} text={`${Math.round((thisMonth / be.sales) * 100)}%`} /> : null}
      </Card>
    </>
  );
}

function SoftwareTab({ list, reload }: { list: Software[]; reload: () => void }) {
  const [edit, setEdit] = useState<Software | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const monthly = list.filter((x) => x.active).reduce((t, x) => t + perMonth(x.cost, x.billing), 0);
  return (
    <>
      <Tiles columns={2}>
        <Tile label="Each month" value={money(monthly)} />
        <Tile label="Each year" value={money(monthly * 12)} />
      </Tiles>
      {edit ? (
        <Card title={edit.id ? edit.name : 'Add software'}>
          <FormField label="Name (e.g. Shopify, Canva, Klaviyo)">
            <TextField value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} accessibilityLabel="Name" />
          </FormField>
          <NumberField label="Cost" value={edit.cost} onChange={(cost) => setEdit({ ...edit, cost: cost ?? 0 })} />
          <Chips
            options={(['weekly', 'monthly', 'quarterly', 'yearly'] as Billing[]).map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))}
            value={edit.billing}
            onChange={(billing) => setEdit({ ...edit, billing: billing as Billing })}
          />
          <FormField label="Currency">
            <TextField value={edit.currency} onChangeText={(currency) => setEdit({ ...edit, currency: currency.toUpperCase().slice(0, 3) })} autoCapitalize="characters" accessibilityLabel="Currency" />
          </FormField>
          <FormField label="Next renewal (YYYY-MM-DD)">
            <TextField value={edit.nextRenewal ?? ''} onChangeText={(t) => setEdit({ ...edit, nextRenewal: t || null })} placeholder="2027-02-01" accessibilityLabel="Next renewal" />
          </FormField>
          <SwitchRow label="Still using it" value={edit.active} onChange={(active) => setEdit({ ...edit, active })} />
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              if (edit.nextRenewal && !isDate(edit.nextRenewal)) return setMsg('Enter the renewal date as YYYY-MM-DD.');
              const r = await software.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await software.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
          {msg ? <Text style={s.danger}>{msg}</Text> : null}
        </Card>
      ) : (
        <Button label="Add software or a subscription" onPress={() => setEdit(blankSoftware())} />
      )}
      <Card>
        {list.length === 0 ? <Text style={s.muted}>List the apps and services you pay for. NexGain reminds you 3 days before each renews.</Text> : null}
        {list.map((x) => (
          <Pressable key={x.id} onPress={() => setEdit(x)} accessibilityRole="button">
            <InfoRow label={`${x.name}${x.active ? '' : ' (stopped)'}${x.nextRenewal ? ` · renews ${x.nextRenewal}` : ''}`} value={`${x.currency} ${x.cost.toFixed(2)} ${x.billing}`} />
          </Pressable>
        ))}
      </Card>
    </>
  );
}

function LoansTab({ list, paid, reload }: { list: Loan[]; paid: LoanPayment[]; reload: () => void }) {
  const [edit, setEdit] = useState<Loan | null>(null);
  const [pay, setPay] = useState<{ loanId: string; amount: number | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const open = list.filter((l) => !l.closed);
  return (
    <>
      <Tiles columns={2}>
        <Tile label="Still owing" value={money(open.reduce((t, l) => t + loanLeft(l, paid), 0))} />
        <Tile label="Repayments a month" value={money(open.reduce((t, l) => t + loanPerMonth(l), 0))} />
      </Tiles>
      {edit ? (
        <Card title={edit.id ? edit.lender : 'Add a loan'}>
          <FormField label="Lender (e.g. Shopify Capital, bank)">
            <TextField value={edit.lender} onChangeText={(lender) => setEdit({ ...edit, lender })} accessibilityLabel="Lender" />
          </FormField>
          <Chips options={(Object.keys(LOAN_KIND_LABEL) as LoanKind[]).map((id) => ({ id, label: LOAN_KIND_LABEL[id] }))} value={edit.kind} onChange={(kind) => setEdit({ ...edit, kind: kind as LoanKind })} />
          <NumberField label="Amount borrowed" value={edit.amountBorrowed} onChange={(n) => setEdit({ ...edit, amountBorrowed: n ?? 0 })} />
          <NumberField label="Total to pay back (incl. interest / fee)" value={edit.totalToRepay} onChange={(totalToRepay) => setEdit({ ...edit, totalToRepay })} />
          <NumberField label="Interest rate % (optional)" value={edit.interestRate} onChange={(interestRate) => setEdit({ ...edit, interestRate })} />
          <Chips
            options={[
              { id: 'weekly', label: 'Weekly' },
              { id: 'fortnightly', label: 'Fortnightly' },
              { id: 'monthly', label: 'Monthly' },
              { id: 'daily', label: 'Daily' },
              { id: 'percent_of_sales', label: '% of sales' },
            ]}
            value={edit.frequency}
            onChange={(frequency) => setEdit({ ...edit, frequency: frequency as LoanFrequency })}
          />
          {edit.frequency === 'percent_of_sales' ? (
            <NumberField label="% of each day’s sales" value={edit.percentOfSales} onChange={(percentOfSales) => setEdit({ ...edit, percentOfSales })} />
          ) : (
            <>
              <NumberField label="Repayment" value={edit.repayment} onChange={(n) => setEdit({ ...edit, repayment: n ?? 0 })} />
              <FormField label="Next repayment (YYYY-MM-DD)">
                <TextField value={edit.nextDue ?? ''} onChangeText={(t) => setEdit({ ...edit, nextDue: t || null })} accessibilityLabel="Next repayment" />
              </FormField>
            </>
          )}
          <SwitchRow label="Paid off" value={edit.closed} onChange={(closed) => setEdit({ ...edit, closed })} />
          <Button
            label="Save"
            onPress={async () => {
              if (edit.nextDue && !isDate(edit.nextDue)) return setMsg('Enter the date as YYYY-MM-DD.');
              const r = await loans.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="Add a loan" onPress={() => setEdit(blankLoan())} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {list.map((l) => {
        const left = loanLeft(l, paid);
        const total = l.totalToRepay ?? l.amountBorrowed;
        return (
          <Card key={l.id}>
            <Pressable onPress={() => setEdit(l)} accessibilityRole="button">
              <Text style={s.title}>
                {l.lender} · {LOAN_KIND_LABEL[l.kind]}
                {l.closed ? ' (paid off)' : ''}
              </Text>
              <BarRow label="Paid back" value={total - left} max={total || 1} text={`${money(total - left)} of ${money(total)}`} sub={l.frequency === 'percent_of_sales' ? `${l.percentOfSales ?? 0}% of sales` : `${formatMoney(l.repayment)} ${l.frequency}${l.nextDue ? ` · next ${l.nextDue}` : ''}`} />
            </Pressable>
            {pay?.loanId === l.id ? (
              <>
                <NumberField label="Repayment made" value={pay.amount} onChange={(amount) => setPay({ ...pay, amount })} />
                <Button
                  label="Save repayment"
                  onPress={async () => {
                    if (!pay.amount || pay.amount <= 0) return setMsg('Enter the amount.');
                    const r = await loanPayments.save({ id: null, loanId: l.id!, paidOn: dayKey(new Date()), amount: pay.amount, notes: '' });
                    if ('error' in r) return setMsg(r.error);
                    setPay(null);
                    reload();
                  }}
                />
              </>
            ) : !l.closed ? (
              <Button label="Record a repayment" variant="secondary" onPress={() => setPay({ loanId: l.id!, amount: l.repayment || null })} />
            ) : null}
          </Card>
        );
      })}
    </>
  );
}

function TaxTab({ data }: { data: RData }) {
  const [today] = useState(() => dayKey(new Date()));
  const [list, setList] = useState<TaxRegistration[] | null>(null);
  const [edit, setEdit] = useState<TaxRegistration | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    taxRegistrations.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const countries = overseasSales(data, today);
  const max = Math.max(1, ...countries.map((c) => c.sales));
  return (
    <>
      <Card title="Sales per country (last 12 months)">
        {countries.length === 0 ? <Text style={s.muted}>No orders with a shipping country yet.</Text> : null}
        {countries.map((c) => (
          <BarRow key={c.key} label={c.key} value={c.sales} max={max} text={money(c.sales)} sub={`${c.orders} orders`} />
        ))}
        <Text style={s.small}>Totals in your currency incl. tax, as orders came in.</Text>
      </Card>
      <Card title="Where you’re registered">
        {(list ?? []).map((t) => (
          <Pressable key={t.id} onPress={() => setEdit(t)} accessibilityRole="button">
            <InfoRow label={`${t.country}${t.region ? `-${t.region}` : ''} ${t.kind.toUpperCase().replace('_', ' ')}${t.number ? ` · ${t.number}` : ''}`} value={t.registered ? 'Registered' : 'Watching'} tone={t.registered ? 'good' : 'warn'} />
          </Pressable>
        ))}
        {edit ? (
          <View style={{ gap: 8 }}>
            <FormField label="Country (2 letters, e.g. GB, US, NZ)">
              <TextField value={edit.country} onChangeText={(country) => setEdit({ ...edit, country: country.toUpperCase().slice(0, 2) })} autoCapitalize="characters" accessibilityLabel="Country" />
            </FormField>
            <FormField label="State (US only, e.g. CA)">
              <TextField value={edit.region} onChangeText={(region) => setEdit({ ...edit, region: region.toUpperCase() })} autoCapitalize="characters" accessibilityLabel="State" />
            </FormField>
            <Chips
              options={[
                { id: 'gst', label: 'GST' },
                { id: 'vat', label: 'VAT' },
                { id: 'sales_tax', label: 'Sales tax' },
                { id: 'other', label: 'Other' },
              ]}
              value={edit.kind}
              onChange={(kind) => setEdit({ ...edit, kind: kind as TaxRegistration['kind'] })}
            />
            <SwitchRow label="Registered" value={edit.registered} onChange={(registered) => setEdit({ ...edit, registered })} />
            <FormField label="Registration number">
              <TextField value={edit.number} onChangeText={(number) => setEdit({ ...edit, number })} accessibilityLabel="Registration number" />
            </FormField>
            <NumberField label="Rate %" value={edit.rate} onChange={(rate) => setEdit({ ...edit, rate })} />
            <NumberField label="Threshold (to watch)" value={edit.threshold} onChange={(threshold) => setEdit({ ...edit, threshold })} />
            <Button
              label="Save"
              onPress={async () => {
                if (!/^[A-Z]{2}$/.test(edit.country)) return setMsg('Enter a 2-letter country code.');
                const r = await taxRegistrations.save(edit);
                if ('error' in r) return setMsg(r.error);
                setEdit(null);
                setMsg(null);
                reload();
              }}
            />
            <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
          </View>
        ) : (
          <Button
            label="Add a registration"
            variant="secondary"
            onPress={() => setEdit({ id: null, country: 'AU', region: '', kind: 'gst', registered: true, number: '', rate: 10, threshold: 75000, thresholdCurrency: 'AUD', notes: '' })}
          />
        )}
        {msg ? <Text style={s.danger}>{msg}</Text> : null}
      </Card>
      <Card title="Selling overseas: the rules">
        {TAX_GUIDE.map((g) => {
          const sold = countries.filter((c) => c.key === g.country || c.key.startsWith(`${g.country}-`)).reduce((t, c) => t + c.sales, 0);
          return (
            <View key={g.country} style={{ gap: 2, paddingVertical: 4 }}>
              <InfoRow label={g.label} value={sold ? money(sold) : '—'} />
              <Text style={s.small}>{g.note}</Text>
            </View>
          );
        })}
        <Text style={s.small}>A guide only: rules change, so check with your accountant before registering.</Text>
      </Card>
    </>
  );
}
