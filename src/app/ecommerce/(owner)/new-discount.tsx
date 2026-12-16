import { Redirect } from 'expo-router';

// Home's "Create discount" quick action: Marketing › Discounts with a new code open.
export default function Screen() {
  return <Redirect href={{ pathname: '/ecommerce/marketing', params: { tab: 'discounts', new: '1' } } as never} />;
}
