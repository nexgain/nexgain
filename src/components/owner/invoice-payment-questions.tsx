import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { loadDocs } from '@/data/invoices';
import { formatMoney } from '@/data/payroll';
import { answerInvoiceQuestion, loadInvoiceQuestions, SOURCE_NAME, useInvoiceQuestions, type InvoiceQuestion } from '@/data/sales-connections';

/**
 * Service businesses: Stripe / Square payments that might pay an invoice, when
 * NexGain isn't sure ("Is this $450 Stripe payment for INV-0004?"). Yes marks
 * the invoice Paid; No leaves the payment as income. Certain matches (same
 * amount and the invoice number or customer's email) are marked Paid by themselves.
 */
export function InvoicePaymentQuestions() {
  const questions = useInvoiceQuestions();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useFocusEffect(
    useCallback(() => {
      loadInvoiceQuestions().catch(() => {});
    }, []),
  );

  if (!questions.length && !note) return null;

  async function answer(q: InvoiceQuestion, yes: boolean) {
    setBusy(q.saleId);
    setNote(null);
    const error = await answerInvoiceQuestion(q.saleId, yes);
    setBusy(null);
    if (error) return setNote({ tone: 'error', text: error });
    if (yes) loadDocs().catch(() => {});
    setNote({ tone: 'ok', text: yes ? `${q.invoiceNumber} is marked as paid.` : 'Okay, it stays as income (not linked to an invoice).' });
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Payments to check</Text>
      {questions.map((q) => (
        <View key={q.saleId} style={styles.question}>
          <Text style={styles.text}>
            Is this {formatMoney(q.amount)} {SOURCE_NAME[q.source] ?? q.source} payment for {q.invoiceNumber}
            {q.clientName ? ` (${q.clientName})` : ''}?
          </Text>
          <Text style={styles.muted}>
            {new Date(q.soldAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
            {q.description ? ` · ${q.description}` : ''}
            {q.paymentDetail ? ` · ${q.paymentDetail}` : ''}
          </Text>
          <View style={styles.row}>
            <Pressable onPress={() => answer(q, true)} disabled={busy === q.saleId} accessibilityRole="button" style={styles.yes}>
              <Text style={styles.yesText}>Yes, mark it paid</Text>
            </Pressable>
            <Pressable onPress={() => answer(q, false)} disabled={busy === q.saleId} accessibilityRole="button" style={styles.no}>
              <Text style={styles.noText}>No</Text>
            </Pressable>
          </View>
        </View>
      ))}
      {note && <Text style={[styles.muted, note.tone === 'error' ? styles.error : styles.ok]}>{note.text}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.two, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.surface, borderWidth: 1, borderColor: C.warning },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  question: { gap: Spacing.one, paddingTop: Spacing.two, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  text: { color: C.text, fontSize: 16, lineHeight: 22 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.one },
  yes: { backgroundColor: C.accent, borderRadius: Radius.medium, paddingHorizontal: Spacing.three, minHeight: 44, justifyContent: 'center' },
  yesText: { color: C.onAccent, fontSize: 15, fontWeight: '700' },
  no: { borderWidth: 1, borderColor: C.border, borderRadius: Radius.medium, paddingHorizontal: Spacing.three, minHeight: 44, justifyContent: 'center' },
  noText: { color: C.text, fontSize: 15, fontWeight: '600' },
  ok: { color: C.success },
  error: { color: C.danger },
});
