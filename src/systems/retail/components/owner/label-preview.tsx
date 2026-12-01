// NexGain Retail: a pop-up showing one barcode label as it will print (the
// Code 128 barcode, product name, size / colour, and the code in text
// underneath), with Print label and Download / Share label. Opened after
// "No barcode? Create one" on Add Product, and from a size's barcode on
// Product Details to reprint a lost or damaged label.
import { useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';

import { printSingleLabel, shareSingleLabel, type Label } from '@/systems/retail/components/owner/barcode-labels';
import { StockIcons } from '@/systems/retail/components/owner/stock-ui';
import { Button } from '@/systems/retail/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { canEncode128, code128Svg } from '@/systems/retail/data/code128';

const SHARE = { ios: 'square.and.arrow.up', android: 'share', web: 'share' } as const;

export function LabelPreview({
  label,
  note,
  onClose,
}: {
  /** The label to show; null hides the pop-up. */
  label: Label | null;
  /** A line under the preview, e.g. a reminder to save the product. */
  note?: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<'print' | 'share' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ok = !!label && canEncode128(label.barcode);

  async function run(kind: 'print' | 'share') {
    if (!label) return;
    setBusy(kind);
    setError(null);
    try {
      await (kind === 'print' ? printSingleLabel(label) : shareSingleLabel(label));
    } catch (e) {
      // Closing the print screen without printing isn't a problem.
      const text = e instanceof Error ? e.message : '';
      if (!/cancel/i.test(text)) setError(kind === 'print' ? 'Couldn’t open printing. Try Download / Share instead.' : 'Couldn’t make the label. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal visible={!!label} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + Spacing.three }]}>
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={styles.title}>Barcode label</Text>
          {label && ok ? (
            <View style={styles.label} accessible accessibilityLabel={`Label: ${label.name}${label.option ? `, ${label.option}` : ''}, barcode ${label.barcode}`}>
              <Text style={styles.name} numberOfLines={2}>
                {label.name || 'Product name'}
              </Text>
              {label.option ? <Text style={styles.option}>{label.option}</Text> : null}
              <View style={styles.bars}>
                <SvgXml xml={code128Svg(label.barcode, { height: 60 })} width="100%" height="100%" />
              </View>
              <Text style={styles.code}>{label.barcode}</Text>
            </View>
          ) : (
            <Text style={styles.error}>This barcode has characters a label can’t print.</Text>
          )}
          {note ? <Text style={styles.note}>{note}</Text> : null}
          {error && (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          )}
          <Button label={busy === 'print' ? 'Opening…' : 'Print label'} icon={StockIcons.printer} onPress={() => run('print')} disabled={!ok || busy !== null} />
          <Button label={busy === 'share' ? 'Making PDF…' : 'Download / Share label'} icon={SHARE} variant="secondary" onPress={() => run('share')} disabled={!ok || busy !== null} />
          <Button label="Done" variant="secondary" onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: Radius.large, borderTopRightRadius: Radius.large, backgroundColor: C.background },
  body: { padding: Spacing.three, gap: Spacing.three - 4 },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  // The label itself: black on white like the printed sticker, 63.5 x 38.1 mm in proportion.
  label: {
    alignSelf: 'center',
    width: 300,
    maxWidth: '100%',
    aspectRatio: 63.5 / 38.1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: '#fff',
  },
  name: { color: '#000', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  option: { color: '#000', fontSize: 13, textAlign: 'center' },
  bars: { width: '100%', flex: 1, minHeight: 50, marginTop: 6 },
  code: { color: '#000', fontSize: 13, letterSpacing: 1, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  note: { color: C.textSecondary, fontSize: 14, textAlign: 'center' },
  error: { color: C.danger, fontSize: 14, fontWeight: '600' },
});
