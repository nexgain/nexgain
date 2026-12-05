import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { Button, Card, EmptyState, Icon, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { router } from '@/lib/nav';
import { BackLink, MenuIcons, MenuItemRow } from '@/systems/hospitality/components/owner/menu-ui';
import { setItemActive, useHospitalityLoaded, useMenuCategories, useMenuItems, type MenuItem } from '@/systems/hospitality/data/menu';
import { useHasOrdering } from '@/systems/hospitality/data/ordering';
import { dateKey, isSpecialNow } from '@/systems/hospitality/data/sales-stats';

const SPECIALS = 'specials';
const NO_CATEGORY = 'No category';
const RIGHT = { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' } as const;
const DOWN = { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' } as const;

// The Menu tab: the category headings ("Mains (8)"), each with an arrow:
// tap it to open the category and see its meals, tap again to close it (all
// start closed). Searching opens the categories with matches. Specials running
// today are a heading at the top. The switch on each item hides it (86'd or seasonal).
//
// Opened from the Dashboard's "Open the menu" button (?from=dashboard), it
// shows "‹ Dashboard" in the top left, and Android's back button goes back to
// the Dashboard too. Tapping the Menu tab at the bottom clears it.
export default function MenuScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const navigation = useNavigation();
  const fromDashboard = from === 'dashboard';

  const backToDashboard = useCallback(() => {
    navigation.setParams({ from: undefined } as never);
    router.navigate('/hospitality/dashboard');
  }, [navigation]);

  // The Menu tab button at the bottom: the owner chose Menu themselves, so no back arrow.
  useEffect(
    () => navigation.addListener('tabPress' as never, () => navigation.setParams({ from: undefined } as never)),
    [navigation],
  );

  // Android's back button (and back swipe) goes back to the Dashboard instead of closing the app.
  useFocusEffect(
    useCallback(() => {
      if (!fromDashboard) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        backToDashboard();
        return true;
      });
      return () => sub.remove();
    }, [fromDashboard, backToDashboard]),
  );

  const loaded = useHospitalityLoaded();
  // Restaurants and cafes: the Ingredients list (to order from suppliers).
  const ordering = useHasOrdering();
  const categories = [...useMenuCategories()].sort((a, b) => a.sort - b.sort);
  const items = useMenuItems();
  const [query, setQuery] = useState('');
  // Opened categories (all start closed).
  const [opened, setOpened] = useState<string[]>([]);
  const toggleOpen = (id: string) => setOpened((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
  // While searching, categories with matches open by themselves.
  const isOpen = (id: string, count: number) => opened.includes(id) || (!!query.trim() && count > 0);
  const [error, setError] = useState<string | null>(null);
  const today = dateKey(new Date());

  const q = query.trim().toLowerCase();
  const matches = (i: MenuItem) => !q || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q);
  const specials = items.filter((i) => isSpecialNow(i, today) && matches(i));
  const uncategorised = items.filter((i) => !i.categoryId || !categories.some((c) => c.id === i.categoryId));

  const sections = [
    ...categories.map((c) => ({ id: c.id, name: c.name, items: items.filter((i) => i.categoryId === c.id) })),
    ...(uncategorised.length ? [{ id: 'none', name: NO_CATEGORY, items: uncategorised }] : []),
  ].map((s) => ({ ...s, items: s.items.filter(matches).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)) }));


  async function toggle(item: MenuItem, on: boolean) {
    setError(null);
    try {
      await setItemActive(item.id, on);
    } catch (e) {
      setError(`Couldn’t update ${item.name}: ${e instanceof Error ? e.message : 'please try again.'}`);
    }
  }

  const open = (item: MenuItem) => router.push({ pathname: '/hospitality/menu-item/[id]', params: { id: item.id } });
  const row = (item: MenuItem, i: number) => (
    <MenuItemRow
      key={item.id}
      item={item}
      showDivider={i > 0}
      special={isSpecialNow(item, today)}
      onPress={() => open(item)}
      right={
        <Switch
          value={item.active}
          onValueChange={(on) => toggle(item, on)}
          trackColor={{ true: C.accent, false: C.inputBorder }}
          thumbColor={C.onAccent}
          ios_backgroundColor={C.inputBorder}
          accessibilityLabel={`${item.name} on sale`}
        />
      }
    />
  );

  return (
    <OwnerScreen>
      {fromDashboard && <BackLink label="Dashboard" onPress={backToDashboard} />}
      <PageHeader
        title="Menu"
        subtitle={`${items.length} item${items.length === 1 ? '' : 's'} in ${categories.length} categor${categories.length === 1 ? 'y' : 'ies'}. The switch hides an item (86’d or out of season).`}
        right={
          <Pressable
            onPress={() => router.push({ pathname: '/hospitality/menu-item/[id]', params: { id: 'new' } })}
            accessibilityRole="button"
            accessibilityLabel="Add a menu item"
            hitSlop={8}
            style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
            <Icon name={MenuIcons.plus} color={C.onAccent} size={18} />
          </Pressable>
        }
      />

      <View style={styles.search}>
        <Icon name={MenuIcons.search} color={C.textSecondary} size={16} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search the menu"
          placeholderTextColor={C.textMuted}
          accessibilityLabel="Search the menu"
          style={styles.searchInput}
          returnKeyType="search"
        />
      </View>

      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      {!loaded ? (
        <ActivityIndicator color={C.accent} style={styles.loading} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState icon={MenuIcons.menu} message="Your menu is empty. Add your first item: its name, price and (if you like) what it costs to make." />
          <Button label="Add an item" icon={MenuIcons.plus} onPress={() => router.push({ pathname: '/hospitality/menu-item/[id]', params: { id: 'new' } })} />
          <Button label="Edit categories" variant="secondary" onPress={() => router.push('/hospitality/menu-categories')} />
        </Card>
      ) : (
        <>
          {specials.length > 0 && (
            <Card>
              <CategoryHeading name="Specials today" count={specials.length} open={isOpen(SPECIALS, specials.length)} onPress={() => toggleOpen(SPECIALS)} />
              {isOpen(SPECIALS, specials.length) && <View>{specials.map(row)}</View>}
            </Card>
          )}
          {sections.map((s) =>
            s.items.length === 0 && q ? null : (
              <Card key={s.id}>
                <CategoryHeading name={s.name} count={s.items.length} open={isOpen(s.id, s.items.length)} onPress={() => toggleOpen(s.id)} />
                {isOpen(s.id, s.items.length) &&
                  (s.items.length ? (
                    <View>{s.items.map(row)}</View>
                  ) : (
                    <Text style={styles.muted}>Nothing in this category yet. Tap + to add an item.</Text>
                  ))}
              </Card>
            ),
          )}
          {q && specials.length === 0 && sections.every((s) => s.items.length === 0) && (
            <Card>
              <EmptyState icon={MenuIcons.search} message={`Nothing on the menu matches “${query.trim()}”.`} />
            </Card>
          )}
          <Button label="Edit categories" icon={MenuIcons.category} variant="secondary" onPress={() => router.push('/hospitality/menu-categories')} />
          {ordering && <Button label="Ingredients" icon={MenuIcons.category} variant="secondary" onPress={() => router.push('/hospitality/ingredients')} />}
        </>
      )}
    </OwnerScreen>
  );
}

/** A category heading: "Mains (8)" with an arrow (right = closed, down = open). Tap to open or close. */
function CategoryHeading({ name, count, open, onPress }: { name: string; count: number; open: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${name}, ${count} item${count === 1 ? '' : 's'}. ${open ? 'Close' : 'Open'}`}
      style={({ pressed }) => [styles.heading, pressed && styles.pressed]}>
      <Text style={styles.headingText} numberOfLines={1}>
        {name} ({count})
      </Text>
      <Icon name={open ? DOWN : RIGHT} color={C.textSecondary} size={16} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, minHeight: 48 },
  headingText: { flex: 1, color: C.text, fontSize: 18, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  loading: { marginTop: Spacing.five },
  addButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accent },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    minHeight: 44,
    borderRadius: Radius.large - 4,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 15, paddingVertical: Spacing.two },
  muted: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  error: { color: C.danger, fontSize: 13, fontWeight: '600' },
});
