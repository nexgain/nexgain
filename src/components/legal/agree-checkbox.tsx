// "I agree to the Terms of Service and Privacy Policy": an unticked checkbox
// with links that open the documents (/legal/...). Used at owner sign-up (all
// 6 systems) and worker sign-up. Sign-up can't continue until it's ticked.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Checkbox, SignupColors as C } from '@/components/signup/fields';
import { LEGAL_DOCS, type LegalDocId } from '@/constants/legal';

export function AgreeCheckbox({
  docs,
  checked,
  onChange,
  error,
}: {
  /** e.g. ['owner_terms', 'privacy'] */
  docs: LegalDocId[];
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Shown under it (e.g. after Next was tapped without ticking). */
  error?: string | false;
}) {
  const open = (id: LegalDocId) => router.push({ pathname: '/legal/[doc]', params: { doc: id } });
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable
          onPress={() => onChange(!checked)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked }}
          accessibilityLabel={`I agree to the ${docs.map((d) => LEGAL_DOCS[d].title).join(' and ')}`}
          hitSlop={10}
          style={styles.box}>
          <Checkbox checked={checked} />
        </Pressable>
        <Text style={styles.text}>
          I agree to the{' '}
          {docs.map((d, i) => (
            <Text key={d}>
              {i > 0 ? (i === docs.length - 1 ? ' and ' : ', ') : ''}
              <Text style={styles.link} onPress={() => open(d)} accessibilityRole="link">
                {LEGAL_DOCS[d].title}
              </Text>
            </Text>
          ))}
          .
        </Text>
      </View>
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  box: { paddingTop: 1 },
  text: { flex: 1, color: C.text, fontSize: 15, lineHeight: 22 },
  link: { color: C.primary, fontWeight: '600', textDecorationLine: 'underline' },
  error: { color: C.danger, fontSize: 13 },
});
