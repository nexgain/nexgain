import { Redirect } from 'expo-router';

// NexGain Entertainment & Leisure: expenses live on the Money tab. Shared
// screens that link to /expenses land there.
export default function LeisureExpensesRedirect() {
  return <Redirect href="/leisure/finances" />;
}
