import { Redirect } from 'expo-router';

// Home's "New purchase order" quick action: the purchase order form.
export default function Screen() {
  return <Redirect href={{ pathname: '/ecommerce/purchase-order/[id]', params: { id: 'new' } } as never} />;
}
