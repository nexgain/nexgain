// NexGain E-commerce: a section that a later update builds (Customers,
// Shipping, Ads...). It shows what the page will do, so the owner knows where
// things will live. The list is in ../constants/sections.ts.
import { StyleSheet, Text, View } from 'react-native';

import { Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';

import { ecStyles as s } from '../components/ec-ui';
import { EC_SECTIONS, type EcSectionId } from '../constants/sections';

export function EcSectionScreen({ id }: { id: EcSectionId }) {
  const section = EC_SECTIONS[id];
  return (
    <OwnerScreen>
      <PageHeader title={section.title} subtitle={section.subtitle} onBack={() => goBack('/ecommerce/menu' as never)} />
      <Card>
        <View style={styles.top}>
          <View style={styles.icon}>
            <Icon name={section.icon} color={C.accent} size={26} />
          </View>
          <View style={s.flex}>
            <Text style={styles.soon}>Coming soon</Text>
            <Text style={s.title}>This page is being built</Text>
          </View>
        </View>
        <Text style={s.muted}>Here you’ll be able to see:</Text>
        {section.coming.map((line) => (
          <View key={line} style={styles.line}>
            <Icon name={OwnerIcons.check} color={C.success} size={16} />
            <Text style={[s.body, s.flex]}>{line}</Text>
          </View>
        ))}
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4 },
  icon: { width: 56, height: 56, borderRadius: Radius.large, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  soon: { color: C.accent, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
});
