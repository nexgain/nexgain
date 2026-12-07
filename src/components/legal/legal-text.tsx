// Shows a legal document's text (src/constants/legal) as readable paragraphs:
// "## " headings, "- " bullet points, "**bold**", blank lines between paragraphs.
import { Fragment } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Colors as C, Spacing } from '@/constants/theme';

/** "Some **bold** text" -> text with the bold parts bold. */
function Inline({ text, style }: { text: string; style: object }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return (
    <Text style={style}>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') ? (
          <Text key={i} style={styles.bold}>
            {p.slice(2, -2)}
          </Text>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </Text>
  );
}

export function LegalText({ body }: { body: string }) {
  const blocks = body.trim().split(/\n\s*\n/);
  return (
    <View style={styles.wrap}>
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (lines[0]!.startsWith('## ')) {
          return (
            <Text key={i} style={styles.heading} accessibilityRole="header">
              {lines[0]!.slice(3)}
            </Text>
          );
        }
        if (lines.every((l) => l.startsWith('- '))) {
          return (
            <View key={i} style={styles.list}>
              {lines.map((l, j) => (
                <View key={j} style={styles.bulletRow}>
                  <Text style={styles.dot}>•</Text>
                  <Inline text={l.slice(2)} style={styles.bulletText} />
                </View>
              ))}
            </View>
          );
        }
        return <Inline key={i} text={lines.join('\n')} style={styles.para} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.three - 4 },
  heading: { color: C.text, fontSize: 18, fontWeight: '700', marginTop: Spacing.two },
  para: { color: C.text, fontSize: 16, lineHeight: 24 },
  list: { gap: Spacing.two },
  bulletRow: { flexDirection: 'row', gap: Spacing.two, paddingRight: Spacing.two },
  dot: { color: C.textSecondary, fontSize: 16, lineHeight: 24 },
  bulletText: { flex: 1, color: C.text, fontSize: 16, lineHeight: 24 },
  bold: { fontWeight: '700' },
});
