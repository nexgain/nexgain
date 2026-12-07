// Legal (More › Legal in every system, owners and workers, and the links at
// sign-up): the Terms of Service, Worker Terms, Privacy Policy and Booking
// Terms, with each one's version and "last updated" date. The text lives in
// src/constants/legal.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Card, goBack, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { BILLING_SUMMARY, COMPANY, LEGAL_DOCS, LEGAL_ORDER } from '@/constants/legal';
import { Colors as C, Spacing } from '@/constants/theme';

export default function LegalScreen() {
  return (
    <OwnerScreen>
      <PageHeader title="Legal" subtitle="Terms and privacy" onBack={() => goBack('/')} />
      <Card>
        {LEGAL_ORDER.map((id, i) => {
          const doc = LEGAL_DOCS[id];
          return (
            <Pressable
              key={id}
              onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: id } })}
              accessibilityRole="link"
              accessibilityLabel={`${doc.title}, version ${doc.version}`}
              style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && styles.pressed]}>
              <View style={styles.flex}>
                <Text style={styles.title}>{doc.title}</Text>
                <Text style={styles.muted}>{doc.audience}</Text>
                <Text style={styles.small}>
                  Version {doc.version} · Last updated {doc.updated}
                </Text>
              </View>
              <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} color={C.textMuted} size={14} />
            </Pressable>
          );
        })}
      </Card>
      <Card title="Subscriptions">
        <Text style={styles.body}>{BILLING_SUMMARY}</Text>
        <Text style={styles.muted}>Before you cancel or delete your account, export your payroll, payslips, invoices, GST and tax records. You’re responsible for keeping the records the law requires.</Text>
      </Card>
      <Text style={styles.small}>
        {COMPANY.name} · ABN {COMPANY.abn} · {COMPANY.email}
      </Text>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.three - 4, minHeight: 56 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  title: { color: C.text, fontSize: 16, fontWeight: '600' },
  body: { color: C.text, fontSize: 15, lineHeight: 22 },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  small: { color: C.textMuted, fontSize: 12, textAlign: 'left' },
  pressed: { opacity: 0.7 },
});
