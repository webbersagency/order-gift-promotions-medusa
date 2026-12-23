# Order Gift Promotions for Medusa v2

A Medusa v2 plugin that automatically adds free gift items to a customer's cart based on their order history. When a customer is about to place their Nth order, matching gift promotions are applied to the cart.

## How It Works

### Automatic Gift Item(s)
1. An admin creates an **order gift promotion** that targets a specific order count (e.g., "on a customer's 3rd order")
2. Each promotion has one or more **gift items** (product variants with quantities)
3. When a cart is created or updated, call `refreshGiftItems` to evaluate eligibility:
   - The customer's completed order history is counted (orders with payment status `captured` or `partially_refunded`, plus `authorized` orders paid through a provider in `countAuthorizedPaymentProviders`, minus the ones `isOrderCounted` leaves out)
   - If `completed orders + 1` matches a promotion's target quantity, the gift items are added to the cart for free
   - Gift items are kept in sync: removed when no longer applicable, quantities corrected if changed

### Disable/Enable Automatic Gift Item(s) on Cart
If you want to allow customers to remove gift items from their cart:
1. Set `ogp_disabled: true` in the cart's metadata. This will cause refreshGiftItems to skip gift syncing and remove any existing gift items for that cart.
2. Whenever you want to allow customers to add gift items back to their cart, remove `ogp_disabled` from the cart's metadata. 

## Installation

```bash
npm install @webbers/order-gift-promotions-medusa
```
**Requirement:** Medusa 2.13.5 or higher.

## Setup

### 1. Register the module

In your Medusa backend's `medusa-config.ts`:

```ts
module.exports = defineConfig({
  projectConfig: {
    // ...
  },
  plugins: [
    // ... other plugins
    '@webbers/order-gift-promotions-medusa'
  ],
})
```

### 2. Run migrations

```bash
npx medusa db:migrate
```

### 3. Wire up cart refreshing

Call `refreshGiftItems` in the `beforeRefreshingPaymentCollection` hook. Example:

```ts
import {refreshCartItemsWorkflow} from "@medusajs/medusa/core-flows"
import {
  refreshCartFields,
  RefreshCartProps,
  refreshGiftItems,
} from "@webbers/order-gift-promotions-medusa/utils"
import {ContainerRegistrationKeys, Modules} from "@medusajs/framework/utils"

refreshCartItemsWorkflow.hooks.beforeRefreshingPaymentCollection(
  async ({input}, {container}) => {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)

    const {
      data: [cart],
    } = await query.graph(
      {
        entity: Modules.CART,
        fields: refreshCartFields,
        filters: {
          id: input.cart_id,
        },
      },
      {
        throwIfKeyNotFound: true,
      }
    )

    const typedCart = cart as unknown as RefreshCartProps

    await refreshGiftItems(
      {
        cart: typedCart,
      },
      container
    )
  }
)
```

### 4. Count orders that are never captured (optional)

Some payment providers never capture in Medusa, for example pay on invoice, where payment is tracked in an invoicing system. Orders paid that way stay `authorized` and would not count as completed orders, so the customer gets the first-order gift on every order. Pass those provider IDs to count their authorized orders:

```ts
await refreshGiftItems(
  {
    cart: typedCart,
    countAuthorizedPaymentProviders: ["pp_on-invoice_on-invoice"],
  },
  container
)
```

### 5. Leave orders out of the count (optional)

Every completed order counts by default. Pass `isOrderCounted` to leave some out, for example orders of only gift cards, and `orderFields` for the order fields it reads:

```ts
await refreshGiftItems(
  {
    cart: typedCart,
    orderFields: ["items.is_giftcard"],
    isOrderCounted: (order) => !order.items.every((item) => item.is_giftcard),
  },
  container
)
```

### 6. Caching (optional)

With Medusa's [Caching Module](https://docs.medusajs.com/resources/infrastructure-modules/caching) enabled, `refreshGiftItems` reads the promotions from the cache instead of the database. The create, update and delete workflows clear that cache entry, so a change applies on the next cart refresh. The entry also expires after 5 minutes.

If you change promotions outside these workflows, clear the entry yourself:

```ts
import {clearOrderGiftPromotionsCache} from "@webbers/order-gift-promotions-medusa/utils"

await clearOrderGiftPromotionsCache(container)
```

## Admin UI

The plugin registers an admin UI page at `/promotions/order-gift-promotions` where you can:

- View all order gift promotions
- Create a new promotion (set the target order count and gift items)
- Edit an existing promotion
- Delete a promotion

## API Endpoints

All endpoints require admin authentication.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/admin/order-gift-promotions` | List all promotions |
| `POST` | `/admin/order-gift-promotions` | Create a promotion |
| `GET` | `/admin/order-gift-promotions/:id` | Get a single promotion |
| `POST` | `/admin/order-gift-promotions/:id` | Update a promotion |
| `DELETE` | `/admin/order-gift-promotions/:id` | Delete a promotion |

### Create/Update payload

```json
{
  "order_quantity": 3,
  "gift_items": [
    {
      "variant_id": "variant_01ABC...",
      "quantity": 1
    }
  ]
}
```

## Development

```bash
pnpm install
pnpm dev     # develop mode
pnpm build   # build plugin
```

## Tests

The integration tests need a local PostgreSQL server, they create and drop their own database. The root `medusa-config.ts` is only used by these tests, the plugin build ignores it:

```bash
DB_USERNAME=postgres DB_PASSWORD=password pnpm test:integration:http
```

## License

MIT — [Webbers B.V.](https://webbers.com)
