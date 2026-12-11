import { useEffect } from 'react';
import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { EmailPreviewHost } from '@/components/email-preview';
import { TermsGate } from '@/components/legal/terms-gate';
import { addWebGlobalStyles } from '@/components/layout/web-global-styles';
import { Colors } from '@/constants/theme';
// Starts listening for logins so the signed-in person's business loads automatically.
import '@/lib/auth';
import { usePushNavigation } from '@/lib/push';

const navigationTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: Colors.accent,
    background: Colors.background,
    card: Colors.surface,
    text: Colors.text,
    border: Colors.border,
  },
};

// Root navigator: the landing screen plus the (owner) and (employee) sections.
// Each section owns its own layout inside its route group folder.
export default function RootLayout() {
  // Web on a computer: pointer cursor and hover on clickable things (does nothing on phones).
  useEffect(addWebGlobalStyles, []);
  // Tapping a message notification opens that conversation.
  usePushNavigation();
  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false }} />
      {/* Preview before sending from a connected Gmail / Outlook account (src/lib/email.ts). */}
      <EmailPreviewHost />
      {/* Asks signed-in owners and workers to accept new versions of the Terms and Privacy Policy (src/constants/legal). */}
      <TermsGate />
    </ThemeProvider>
  );
}
