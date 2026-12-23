import {medusaIntegrationTestRunner} from "@medusajs/test-utils"
import {ContainerRegistrationKeys, Modules} from "@medusajs/framework/utils"
import {MedusaContainer} from "@medusajs/framework/types"
import {
  refreshCartFields,
  RefreshCartProps,
  refreshGiftItems,
  RefreshGiftItemsInput,
} from "../../src/utils/refresh-gift-items"
import {createOrderGiftPromotionWorkflow} from "../../src/workflows/create-order-gift-promotion"
import {updateOrderGiftPromotionWorkflow} from "../../src/workflows/update-order-gift-promotion"
import {deleteOrderGiftPromotionWorkflow} from "../../src/workflows/delete-order-gift-promotion"
import {ORDER_GIFT_PROMOTION_MODULE} from "../../src/modules/order-gift-promotions"
import OrderGiftPromotionModuleService from "../../src/modules/order-gift-promotions/service"

jest.setTimeout(120 * 1000)

const refreshAndListGifts = async (
  container: MedusaContainer,
  cartId: string,
  options: Omit<RefreshGiftItemsInput, "cart"> = {}
) => {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const cartModuleService = container.resolve(Modules.CART)

  const {
    data: [cart],
  } = await query.graph({
    entity: "cart",
    fields: refreshCartFields,
    filters: {id: cartId},
  })

  await refreshGiftItems(
    {cart: cart as unknown as RefreshCartProps, ...options},
    container
  )

  const items = await cartModuleService.listLineItems({cart_id: cartId})

  return items
    .filter((item) => item.metadata?.ogp_gift === true)
    .map((item) => ({
      variant_id: item.variant_id,
      quantity: Number(item.quantity),
    }))
}

medusaIntegrationTestRunner({
  testSuite: ({getContainer}) => {
    describe("promotion changes between cart refreshes", () => {
      it("applies a created, edited and deleted promotion on the next cart refresh", async () => {
        const container = getContainer()
        const productModuleService = container.resolve(Modules.PRODUCT)
        const cartModuleService = container.resolve(Modules.CART)

        const [product] = await productModuleService.createProducts([
          {
            title: "Gifts",
            variants: [
              {title: "Booklet", sku: "gift-booklet"},
              {title: "Shopper", sku: "gift-shopper"},
            ],
          },
        ])
        const booklet = product.variants.find((v) => v.sku === "gift-booklet")!
        const shopper = product.variants.find((v) => v.sku === "gift-shopper")!

        const cart = await cartModuleService.createCarts({
          currency_code: "eur",
          email: "new-customer@example.com",
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([])

        const {result: promotion} = await createOrderGiftPromotionWorkflow(
          container
        ).run({
          input: {
            order_quantity: 1,
            gift_items: [{variant_id: booklet.id, quantity: 1}],
          },
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([
          {variant_id: booklet.id, quantity: 1},
        ])

        const [giftItem] = await container
          .resolve<OrderGiftPromotionModuleService>(ORDER_GIFT_PROMOTION_MODULE)
          .listOrderGiftPromotionGiftItems({promotion_id: promotion.id})

        await updateOrderGiftPromotionWorkflow(container).run({
          input: {
            id: promotion.id,
            order_quantity: 1,
            gift_items: [
              {id: giftItem.id, variant_id: shopper.id, quantity: 2},
            ],
          },
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([
          {variant_id: shopper.id, quantity: 2},
        ])

        await updateOrderGiftPromotionWorkflow(container).run({
          input: {
            id: promotion.id,
            order_quantity: 2,
            gift_items: [
              {id: giftItem.id, variant_id: shopper.id, quantity: 2},
            ],
          },
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([])

        await updateOrderGiftPromotionWorkflow(container).run({
          input: {
            id: promotion.id,
            order_quantity: 1,
            gift_items: [
              {id: giftItem.id, variant_id: shopper.id, quantity: 2},
            ],
          },
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([
          {variant_id: shopper.id, quantity: 2},
        ])

        await deleteOrderGiftPromotionWorkflow(container).run({
          input: {orderGiftPromotion: promotion},
        })

        expect(await refreshAndListGifts(container, cart.id)).toEqual([])
      })
    })

    describe("isOrderCounted", () => {
      it("leaves an order out of the order count", async () => {
        const container = getContainer()
        const paymentModuleService = container.resolve(Modules.PAYMENT)
        const email = "gift-card-buyer@example.com"

        const [product] = await container
          .resolve(Modules.PRODUCT)
          .createProducts([
            {title: "Gifts", variants: [{title: "Booklet", sku: "gift-booklet"}]},
          ])

        await createOrderGiftPromotionWorkflow(container).run({
          input: {
            order_quantity: 1,
            gift_items: [{variant_id: product.variants[0].id, quantity: 1}],
          },
        })

        const order = await container.resolve(Modules.ORDER).createOrders({
          currency_code: "eur",
          email,
          items: [
            {
              title: "Gift card",
              quantity: 1,
              unit_price: 25,
              is_giftcard: true,
            },
          ],
        })
        const collection = await paymentModuleService.createPaymentCollections({
          currency_code: "eur",
          amount: 25,
        })
        await paymentModuleService.updatePaymentCollections(collection.id, {
          status: "completed",
          captured_amount: 25,
        } as never)
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.ORDER]: {order_id: order.id},
          [Modules.PAYMENT]: {payment_collection_id: collection.id},
        })

        const cart = await container
          .resolve(Modules.CART)
          .createCarts({currency_code: "eur", email})

        // By default the paid order counts, so this cart is the second order.
        expect(await refreshAndListGifts(container, cart.id)).toEqual([])

        expect(
          await refreshAndListGifts(container, cart.id, {
            orderFields: ["items.is_giftcard"],
            isOrderCounted: (o) =>
              !o.items.every((item: {is_giftcard: boolean}) => item.is_giftcard),
          })
        ).toHaveLength(1)
      })
    })
  },
})
