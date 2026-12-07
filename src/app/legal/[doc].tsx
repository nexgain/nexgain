// One legal document (/legal/owner_terms, worker_terms, booking_terms or privacy),
// scrollable and readable on a phone. The text lives in src/constants/legal.
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { LegalText } from '@/components/legal/legal-text';
import { goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { isLegalDocId, LEGAL_DOCS } from '@/constants/legal';
import { Colors as C } from '@/constants/theme';

export default function LegalDocScreen() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  if (!isLegalDocId(doc)) {
    return (
      <OwnerScreen>
        <PageHeader title="Legal" onBack={() => goBack('/legal')} />
        <Text style={styles.meta}>That document wasn’t found.</Text>
      </OwnerScreen>
    );
  }
  const d = LEGAL_DOCS[doc];
  return (
    <OwnerScreen>
      <PageHeader title={d.title} subtitle={`Version ${d.version} · Last updated ${d.updated}`} onBack={() => goBack('/legal')} />
      <LegalText body={d.body} />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  meta: { color: C.textSecondary, fontSize: 14 },
});
