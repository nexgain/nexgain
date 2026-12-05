import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { AuthScreen } from '@/components/auth/auth-screen';
import { OptionCard } from '@/components/auth/option-card';
import { AuthColors as C } from '@/components/auth/theme';

// Welcome screen: choose Owner or Employee. After Delete Account (?deleted=1)
// it says the account has been deleted.
export default function WelcomeScreen() {
  const { deleted } = useLocalSearchParams<{ deleted?: string }>();
  return (
    <AuthScreen logoSize="large">
      {deleted === '1' && (
        <View style={styles.deleted} accessibilityRole="alert">
          <Text style={styles.deletedText}>Your account has been deleted.</Text>
        </View>
      )}
      <Text style={styles.tagline}>SMARTER BUSINESS. GREATER GAINS.</Text>
      <Text style={styles.prompt}>Choose how you want to sign in</Text>
      <View style={styles.cards}>
        <OptionCard
          icon={{ ios: 'building.2.fill', android: 'business', web: 'business' }}
          title="Owner"
          subtitle="Manage your business"
          onPress={() => router.push('/owner-access')}
        />
        <OptionCard
          icon={{ ios: 'person.2.fill', android: 'group', web: 'group' }}
          title="Employee"
          subtitle="View your work and pay"
          onPress={() => router.push('/employee-access')}
        />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  deleted: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    marginBottom: 12,
  },
  deletedText: {
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  tagline: {
    color: C.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 3,
    textAlign: 'center',
    marginTop: -4,
  },
  prompt: {
    color: C.text,
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 28,
    marginBottom: 4,
  },
  cards: {
    gap: 14,
  },
});
