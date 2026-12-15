import { Redirect } from 'expo-router';

// Home's "Add product" quick action: the product form.
export default function Screen() {
  return <Redirect href={{ pathname: '/ecommerce/product/[id]', params: { id: 'new' } } as never} />;
}
