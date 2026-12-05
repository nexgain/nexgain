import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { linkItem, loadUnmatchedItems, SOURCE_NAME, timeAgo, useUnmatchedItems, type UnmatchedItem } from '@/data/sales-connections';

export type MatchChoice = { id: string; label: string; sub?: string };

/**
 * "Match these items": items from the till / online shop that NexGain couldn't
 * match to the menu (café) or a product (retail). The owner picks what each one
 * is ONCE; NexGain remembers it for every later sale, and past sales update too.
 */
export function MatchItems({ choices, kind }: { choices: MatchChoice[]; kind: 'menu' | 'product' }) {
  const items = useUnmatchedItems();
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useFocusEffect(
    useCallback(() => {
      loadUnmatchedItems().catch(() => {});
    }, []),
  );

  async function save(item: UnmatchedItem, to: { menuItemId?: string; variantId?: string; ignore?: boolean }, label: string) {
    const error = await linkItem(item, to);
    setOpen(null);
    setMessage(error ? { tone: 'error', text: error } : { tone: 'ok', text: to.ignore ? `${item.name}: left out from now on.` : `${item.name} is now “${label}”. NexGain will remember it.` });
  }

  if (!items.length) {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>All matched ✓</Text>
        <Text style={styles.muted}>Every item from your till and online shop is matched to your {kind === 'menu' ? 'menu' : 'products'}.</Text>
        {message && <Text style={[styles.note, message.tone === 'error' ? styles.error : styles.ok]}>{message.text}</Text>}
      </View>
    );
  }

  return (
    <View style={styles.list}>
      <Text style={styles.muted}>
        Tap an item and choose what it is on your {kind === 'menu' ? 'menu' : 'products list'}. You only do this once for each item.
      </Text>
      {message && <Text style={[styles.note, message.tone === 'error' ? styles.error : styles.ok]}>{message.text}</Text>}
      {items.map((item) => {
        const key = `${item.source}|${item.itemKey}`;
        return (
          <View key={key} style={styles.card}>
            <Pressable onPress={() => setOpen(open === key ? null : key)} accessibilityRole="button" accessibilityState={{ expanded: open === key }}>
              <Text style={styles.title}>
                {item.name}
                {item.variation ? ` (${item.variation})` : ''}
              </Text>
              <Text style={styles.muted}>
                From {SOURCE_NAME[item.source] ?? item.source} · sold {Number(item.timesSold.toFixed(2))} · last {timeAgo(item.lastSold)}
                {item.sku ? ` · SKU ${item.sku}` : ''}
              </Text>
              {open !== key && <Text style={styles.link}>Match it ›</Text>}
            </Pressable>
            {open === key && (
              <Picker
                choices={choices}
                kind={kind}
                initial={item.name}
                onPick={(c) => save(item, kind === 'menu' ? { menuItemId: c.id } : { variantId: c.id }, c.label)}
                onIgnore={() => save(item, { ignore: true }, '')}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

function Picker({
  choices,
  kind,
  initial,
  onPick,
  onIgnore,
}: {
  choices: MatchChoice[];
  kind: 'menu' | 'product';
  initial: string;
  onPick: (c: MatchChoice) => void;
  onIgnore: () => void;
}) {
  const [query, setQuery] = useState(initial.split(/\s+/)[0] ?? '');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = choices.filter((c) => words.every((w) => `${c.label} ${c.sub ?? ''}`.toLowerCase().includes(w))).slice(0, 30);
  return (
    <View style={styles.picker}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={kind === 'menu' ? 'Search your menu' : 'Search your products'}
        placeholderTextColor={C.textSecondary}
        style={styles.search}
        accessibilityLabel="Search"
        autoCorrect={false}
      />
      <ScrollView style={styles.choices} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {shown.length === 0 ? (
          <Text style={styles.muted}>Nothing found. {kind === 'menu' ? 'Add it to your menu first' : 'Add the product first'}, or try another word.</Text>
        ) : (
          shown.map((c) => (
            <Pressable key={c.id} onPress={() => onPick(c)} accessibilityRole="button" style={styles.choice}>
              <Text style={styles.choiceText}>{c.label}</Text>
              {c.sub ? <Text style={styles.muted}>{c.sub}</Text> : null}
            </Pressable>
          ))
        )}
      </ScrollView>
      <Pressable onPress={onIgnore} accessibilityRole="button" style={styles.ignore}>
        <Text style={styles.ignoreText}>Not one of mine (e.g. a gift card) — leave it out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three },
  card: { gap: Spacing.one, padding: Spacing.three, borderRadius: Radius.medium, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  muted: { color: C.textSecondary, fontSize: 14, lineHeight: 20 },
  link: { color: C.accent, fontSize: 15, fontWeight: '600', marginTop: Spacing.one },
  note: { fontSize: 14, lineHeight: 20 },
  ok: { color: C.success },
  error: { color: C.danger },
  picker: { gap: Spacing.two, marginTop: Spacing.two },
  search: {
    color: C.text,
    fontSize: 16,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: Radius.medium,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    minHeight: 48,
    backgroundColor: C.background,
  },
  choices: { maxHeight: 280 },
  choice: { paddingVertical: Spacing.two, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border, minHeight: 48, justifyContent: 'center' },
  choiceText: { color: C.text, fontSize: 16 },
  ignore: { paddingVertical: Spacing.two, minHeight: 44, justifyContent: 'center' },
  ignoreText: { color: C.textSecondary, fontSize: 14, textDecorationLine: 'underline' },
});
