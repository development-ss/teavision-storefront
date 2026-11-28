import Image from 'next/image'
import Link from 'next/link'
import { Check, Leaf } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Price } from '@/components/ui/price'
import { getSizedShopifyImageUrl } from '@/lib/shopify/image-url'
import {
  getVariantMaximumQuantity,
  getVariantMinimumQuantity,
  getVariantQuantityIncrement,
} from '@/lib/shopify/quantity-rules'
import type {
  Cart,
  CartDiscountAllocation,
  Money,
  VolumeDiscountTier,
} from '@/lib/shopify/types'
import { getHulkDiscountedUnitPrice } from '@/lib/shopify/volume-discounts'

import { CartCheckoutForm } from './checkout-form'
import type { CartAccountContextState } from './account-context'
import { CartLineActions } from './line-actions'
import { CartLineRemove } from './line-remove'
import { TrustSignalList } from './trust-signal-list'

type CartViewProps = {
  accountEmail?: string | null
  accountContextState?: CartAccountContextState
  cart: Cart | null
  checkoutError?: 'note-update-failed' | null
  /**
   * Hulk tiers by product handle. `null` means the tiers could not be
   * loaded for that product.
   */
  volumeDiscountTiersByHandle?: Readonly<
    Record<string, readonly VolumeDiscountTier[] | null>
  >
}

const SAVINGS_EPSILON = 0.005

type CartLine = Cart['lines'][number]
type CartLineDiscountAllocation = CartLine['discountAllocations'][number]

type LineDisplayPricing = {
  unitPrice: Money
  unitCompareAtPrice?: Money
  totalPrice: Money
  totalCompareAtPrice?: Money
}

type CartDisplayPricing = {
  subtotalPrice: Money
  subtotalCompareAtPrice?: Money
  savings: Money | null
}

/** One line's share of an order-level discount. */
type LineOrderDiscountShare = {
  title: string | null
  discountedAmount: Money
}

function parseMoneyAmount(money: Money): number {
  const amount = Number.parseFloat(money.amount)
  return Number.isFinite(amount) ? amount : 0
}

function makeMoney(amount: number, currencyCode: string): Money {
  return {
    amount: Math.max(0, amount).toFixed(2),
    currencyCode,
  }
}

function divideMoney(money: Money, divisor: number): Money {
  if (divisor <= 0) return money

  return makeMoney(parseMoneyAmount(money) / divisor, money.currencyCode)
}

function getSavingsAmount(original: Money, discounted: Money): Money | null {
  if (original.currencyCode !== discounted.currencyCode) return null

  const savings = parseMoneyAmount(original) - parseMoneyAmount(discounted)
  if (savings <= SAVINGS_EPSILON) return null

  return makeMoney(savings, original.currencyCode)
}

function getBaseUnitPrice(line: CartLine): Money {
  return (
    line.cost.compareAtAmountPerQuantity ??
    divideMoney(line.cost.subtotalAmount, line.quantity)
  )
}

function sumMoneyAmounts(
  amounts: readonly { discountedAmount: Money }[],
  currencyCode: string,
): number {
  return amounts.reduce(
    (total, { discountedAmount }) =>
      discountedAmount.currencyCode === currencyCode
        ? total + parseMoneyAmount(discountedAmount)
        : total,
    0,
  )
}

function toCents(amount: number): number {
  return Math.round(amount * 100)
}

/**
 * Order-level discounts on the products (for example an automatic "% off
 * the order" discount). Line discounts such as the Hulk bulk discount are on
 * each cart line instead, and shipping discounts never change product
 * prices, so neither is in this list.
 */
function getOrderDiscounts(cart: Cart): CartDiscountAllocation[] {
  const currencyCode = cart.cost.totalAmount.currencyCode

  return cart.discountAllocations.filter(
    (discount) =>
      discount.targetType === 'line-item' &&
      discount.discountedAmount.currencyCode === currencyCode &&
      parseMoneyAmount(discount.discountedAmount) > SAVINGS_EPSILON,
  )
}

/**
 * Splits each order-level discount across the cart lines in proportion to
 * each line's price after its own discounts, as Shopify checkout does. The
 * shares are whole cents and add up exactly to the discount, with leftover
 * cents going to the lines with the largest remainders.
 */
function getLineOrderDiscountShares(
  cart: Cart,
  orderDiscounts: readonly CartDiscountAllocation[],
): Map<string, LineOrderDiscountShare[]> {
  const currencyCode = cart.cost.totalAmount.currencyCode
  const sharesByLineId = new Map<string, LineOrderDiscountShare[]>()
  const lines = cart.lines.filter(
    (line) => line.cost.totalAmount.currencyCode === currencyCode,
  )
  if (lines.length === 0) return sharesByLineId

  const lineWeights = lines.map((line) =>
    Math.max(0, toCents(parseMoneyAmount(line.cost.totalAmount))),
  )
  const totalWeight = lineWeights.reduce((total, weight) => total + weight, 0)

  for (const discount of orderDiscounts) {
    const discountCents = toCents(parseMoneyAmount(discount.discountedAmount))
    if (discountCents <= 0) continue

    const exactShares = lines.map((_, index) =>
      totalWeight > 0
        ? (discountCents * (lineWeights[index] ?? 0)) / totalWeight
        : index === 0
          ? discountCents
          : 0,
    )
    const shareCents = exactShares.map((share) => Math.floor(share))
    let leftoverCents =
      discountCents - shareCents.reduce((total, share) => total + share, 0)

    const indexesByRemainder = exactShares
      .map((share, index) => ({ index, remainder: share - Math.floor(share) }))
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index)

    for (const { index } of indexesByRemainder) {
      if (leftoverCents <= 0) break
      shareCents[index] = (shareCents[index] ?? 0) + 1
      leftoverCents -= 1
    }

    lines.forEach((line, index) => {
      const cents = shareCents[index] ?? 0
      if (cents <= 0) return

      const shares = sharesByLineId.get(line.id) ?? []
      shares.push({
        title: discount.title,
        discountedAmount: makeMoney(cents / 100, currencyCode),
      })
      sharesByLineId.set(line.id, shares)
    })
  }

  return sharesByLineId
}

function getLineDisplayPricing(
  line: CartLine,
  orderDiscountShares: readonly LineOrderDiscountShare[],
): LineDisplayPricing {
  const compareAtPrice =
    line.cost.compareAtAmountPerQuantity ?? getBaseUnitPrice(line)
  const orderDiscountAmount = sumMoneyAmounts(
    orderDiscountShares,
    line.cost.totalAmount.currencyCode,
  )
  const totalPrice =
    orderDiscountAmount > SAVINGS_EPSILON
      ? makeMoney(
          parseMoneyAmount(line.cost.totalAmount) - orderDiscountAmount,
          line.cost.totalAmount.currencyCode,
        )
      : line.cost.totalAmount
  const lineCompareTotal = getSavingsAmount(
    line.cost.subtotalAmount,
    totalPrice,
  )
  const unitPrice = lineCompareTotal
    ? divideMoney(totalPrice, line.quantity)
    : line.cost.amountPerQuantity
  const totalCompareAtPrice = lineCompareTotal
    ? line.cost.subtotalAmount
    : undefined

  return {
    unitPrice,
    unitCompareAtPrice: getSavingsAmount(compareAtPrice, unitPrice)
      ? compareAtPrice
      : undefined,
    totalPrice,
    totalCompareAtPrice,
  }
}

function getNextBulkDiscountPrompt(
  line: CartLine,
  volumeDiscountTiers: readonly VolumeDiscountTier[],
): {
  quantityNeeded: number
  discountPercent: number
} | null {
  const baseUnitPrice =
    line.cost.compareAtAmountPerQuantity ??
    divideMoney(line.cost.subtotalAmount, line.quantity)
  const baseAmount = parseMoneyAmount(baseUnitPrice)
  if (baseAmount <= 0) return null

  const nextNativeTier = line.merchandise.quantityPriceBreaks
    .filter(
      (tier) =>
        tier.minimumQuantity > line.quantity &&
        tier.price.currencyCode === baseUnitPrice.currencyCode,
    )
    .sort((a, b) => a.minimumQuantity - b.minimumQuantity)
    .find((tier) => parseMoneyAmount(tier.price) < baseAmount - SAVINGS_EPSILON)

  if (nextNativeTier) {
    const tierDiscountPercent =
      ((baseAmount - parseMoneyAmount(nextNativeTier.price)) / baseAmount) * 100

    if (tierDiscountPercent <= 0) return null

    return {
      quantityNeeded: nextNativeTier.minimumQuantity - line.quantity,
      discountPercent: tierDiscountPercent,
    }
  }

  const nextVolumeTier = volumeDiscountTiers
    .filter((tier) => tier.minimumQuantity > line.quantity)
    .sort((a, b) => a.minimumQuantity - b.minimumQuantity)[0]

  if (!nextVolumeTier) return null

  return {
    quantityNeeded: nextVolumeTier.minimumQuantity - line.quantity,
    discountPercent: nextVolumeTier.discountPercent,
  }
}

function getCartDisplayPricing(
  cart: Cart,
  orderDiscounts: readonly CartDiscountAllocation[],
): CartDisplayPricing {
  const subtotalPrice = cart.cost.totalAmount
  const currencyCode = subtotalPrice.currencyCode
  let lineSavingsAmount = 0

  for (const line of cart.lines) {
    const lineSavings = getSavingsAmount(
      line.cost.subtotalAmount,
      line.cost.totalAmount,
    )

    if (lineSavings?.currencyCode === currencyCode) {
      lineSavingsAmount += parseMoneyAmount(lineSavings)
    }
  }

  // Line savings are already in the cart subtotal; order-level discounts
  // come off after it, so both count towards what the customer saved.
  const savingsAmount =
    lineSavingsAmount + sumMoneyAmounts(orderDiscounts, currencyCode)
  const savings =
    savingsAmount > SAVINGS_EPSILON
      ? makeMoney(savingsAmount, currencyCode)
      : getSavingsAmount(cart.cost.subtotalAmount, subtotalPrice)
  const subtotalCompareAtPrice = savings
    ? makeMoney(
        parseMoneyAmount(subtotalPrice) + parseMoneyAmount(savings),
        currencyCode,
      )
    : undefined

  return {
    subtotalPrice,
    subtotalCompareAtPrice,
    savings,
  }
}

function formatPercent(value: number): string {
  return new Intl.NumberFormat('en-AU', {
    maximumFractionDigits: 1,
  }).format(value)
}

function getActiveVolumeDiscountTier(
  line: CartLine,
  volumeDiscountTiers: readonly VolumeDiscountTier[],
): VolumeDiscountTier | null {
  return (
    volumeDiscountTiers
      .filter((tier) => line.quantity >= tier.minimumQuantity)
      .sort((a, b) => b.minimumQuantity - a.minimumQuantity)[0] ?? null
  )
}

/**
 * True when an amount equals the discount the active Hulk tier gives this
 * line. The offer's name is merchant-editable, so matching the amount lets
 * the cart recognise the bulk discount whatever the offer is called.
 */
function matchesVolumeDiscountTier(
  discountedAmount: Money,
  line: CartLine,
  tier: VolumeDiscountTier | null,
): boolean {
  if (
    !tier ||
    line.quantity <= 0 ||
    discountedAmount.currencyCode !== line.cost.subtotalAmount.currencyCode
  ) {
    return false
  }

  const baseUnitPrice = divideMoney(line.cost.subtotalAmount, line.quantity)
  const tierUnitPrice = getHulkDiscountedUnitPrice(
    baseUnitPrice,
    tier.discountPercent,
  )
  const expectedAmount =
    (parseMoneyAmount(baseUnitPrice) - parseMoneyAmount(tierUnitPrice)) *
    line.quantity
  if (expectedAmount <= SAVINGS_EPSILON) return false

  // Allow one cent per unit for rounding differences between Hulk and Shopify.
  const tolerance = line.quantity * 0.01 + SAVINGS_EPSILON

  return (
    Math.abs(parseMoneyAmount(discountedAmount) - expectedAmount) <= tolerance
  )
}

/**
 * The bulk discount is recognised only by its amount: it must equal the
 * discount the active Hulk tier gives this line. Discount names are
 * merchant-editable, so they are never used to recognise it.
 */
function isBulkDiscountAllocation(
  discount: CartLineDiscountAllocation,
  line: CartLine,
  tier: VolumeDiscountTier | null,
): boolean {
  return matchesVolumeDiscountTier(discount.discountedAmount, line, tier)
}

function getAppliedBulkDiscountPercent(
  line: CartLine,
  tier: VolumeDiscountTier | null,
): number | null {
  const subtotalAmount = parseMoneyAmount(line.cost.subtotalAmount)
  if (subtotalAmount <= 0) return null

  let bulkDiscountAmount = 0

  for (const discount of line.discountAllocations) {
    if (
      isBulkDiscountAllocation(discount, line, tier) &&
      discount.discountedAmount.currencyCode ===
        line.cost.subtotalAmount.currencyCode
    ) {
      bulkDiscountAmount += parseMoneyAmount(discount.discountedAmount)
    }
  }

  if (bulkDiscountAmount <= SAVINGS_EPSILON) return null

  // Show the tier's own percent (15%, not 14.97%) when the amounts agree.
  if (
    tier &&
    matchesVolumeDiscountTier(
      makeMoney(bulkDiscountAmount, line.cost.subtotalAmount.currencyCode),
      line,
      tier,
    )
  ) {
    return tier.discountPercent
  }

  return (bulkDiscountAmount / subtotalAmount) * 100
}

function getDiscountAllocationLabel(
  discount: CartLineDiscountAllocation,
  line: CartLine,
  tier: VolumeDiscountTier | null,
  volumeDiscountTiersUnavailable: boolean,
): string {
  if (tier && isBulkDiscountAllocation(discount, line, tier)) {
    return `${formatPercent(tier.discountPercent)}% bulk discount`
  }

  // Without the Hulk tiers the bulk discount cannot be told apart from other
  // automatic discounts, so no automatic discount name is shown: the bulk
  // offer's internal name is not meant for customers. A code is what the
  // customer typed, so it is always shown.
  if (volumeDiscountTiersUnavailable && discount.kind !== 'code') {
    return 'Discount'
  }

  return discount.title ?? 'Discount'
}

export function CartView({
  accountEmail = null,
  accountContextState = null,
  cart,
  checkoutError = null,
  volumeDiscountTiersByHandle = {},
}: CartViewProps) {
  if (!cart || cart.totalQuantity === 0) {
    if (accountContextState === 'sync-failed-blocked') {
      return (
        <div className="mx-auto max-w-2xl py-8 sm:py-12">
          <CartCheckoutForm
            accountEmail={accountEmail}
            accountContextState={accountContextState}
            cartIdPresent={Boolean(cart?.id)}
            checkoutError={checkoutError}
          />
        </div>
      )
    }

    return (
      <div className="py-16 text-center sm:py-24">
        <div className="bg-paper-2 mx-auto mb-8 flex size-20 items-center justify-center rounded-2xl">
          <Leaf
            className="text-ink-faint size-10"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </div>
        <h2 className="type-heading-02 text-ink">Your cart is empty</h2>
        <p className="type-body text-ink-soft mx-auto mt-3 max-w-lg">
          Browse our range of 1,000+ teas, herbs, and spices available for
          direct wholesale ordering.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Button href="/collections/all" variant="ghost" size="cta">
            Browse teas
          </Button>
        </div>
        <TrustSignalList layout="inline" />
      </div>
    )
  }

  const itemCountLabel =
    cart.totalQuantity === 1 ? '1 item' : `${cart.totalQuantity} items`
  const orderDiscounts = getOrderDiscounts(cart)
  const orderDiscountSharesByLineId = getLineOrderDiscountShares(
    cart,
    orderDiscounts,
  )
  const cartDisplayPricing = getCartDisplayPricing(cart, orderDiscounts)
  const savingsAreAllBulk =
    orderDiscounts.length === 0 &&
    cart.lines.every((line) => {
      const tier = getActiveVolumeDiscountTier(
        line,
        volumeDiscountTiersByHandle[line.merchandise.product.handle] ?? [],
      )

      return line.discountAllocations.every((discount) =>
        isBulkDiscountAllocation(discount, line, tier),
      )
    })

  return (
    <>
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start xl:gap-10">
        <div className="min-w-0">
          {/* Desktop table header */}
          <div className="text-ink-faint border-hairline hidden border-b pb-3 xl:grid xl:grid-cols-[6rem_minmax(0,1fr)_7rem_10rem_7rem] xl:items-center xl:gap-x-6">
            <span className="type-mono-meta">Photo</span>
            <span className="type-mono-meta">Name</span>
            <span className="type-mono-meta">Price/kg</span>
            <span className="type-mono-meta text-center">Quantity/kg</span>
            <span className="type-mono-meta text-right">Total</span>
          </div>

          <ul
            className="divide-hairline space-y-0 divide-y"
            role="list"
            aria-label="Cart items"
          >
            {cart.lines.map((line) => {
              const product = line.merchandise.product
              const productImage = product.featuredImage
              const productHref = `/products/${product.handle}`
              const variantTitle =
                line.merchandise.title === 'Default Title'
                  ? null
                  : line.merchandise.title
              const hasDiscounts = line.discountAllocations.length > 0
              const orderDiscountShares =
                orderDiscountSharesByLineId.get(line.id) ?? []
              const lineDisplayPricing = getLineDisplayPricing(
                line,
                orderDiscountShares,
              )
              const volumeDiscountTiers =
                volumeDiscountTiersByHandle[product.handle] ?? []
              const volumeDiscountTiersUnavailable =
                volumeDiscountTiersByHandle[product.handle] === null
              const activeVolumeDiscountTier = getActiveVolumeDiscountTier(
                line,
                volumeDiscountTiers,
              )
              const showDiscountAllocations =
                orderDiscountShares.length > 0 ||
                (hasDiscounts &&
                  (!lineDisplayPricing.totalCompareAtPrice ||
                    !line.discountAllocations.every((discount) =>
                      isBulkDiscountAllocation(
                        discount,
                        line,
                        activeVolumeDiscountTier,
                      ),
                    )))
              const nextBulkDiscountPrompt = getNextBulkDiscountPrompt(
                line,
                volumeDiscountTiers,
              )
              const appliedBulkDiscountPercent = getAppliedBulkDiscountPercent(
                line,
                activeVolumeDiscountTier,
              )

              return (
                <li
                  key={line.id}
                  className="border-hairline flex gap-3.5 border-b py-5 last:border-b-0 xl:grid xl:grid-cols-[6rem_minmax(0,1fr)_7rem_10rem_7rem] xl:items-start xl:gap-x-6"
                >
                  {/* Col 1: Product image */}
                  <Link
                    href={productHref}
                    className="bg-paper-2 focus-visible:ring-ring relative size-19 shrink-0 overflow-hidden rounded-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none xl:size-24"
                    aria-label={`View ${product.title}`}
                  >
                    {productImage ? (
                      <Image
                        src={getSizedShopifyImageUrl(productImage.url, 200)}
                        alt=""
                        width={productImage.width ?? 200}
                        height={productImage.height ?? 200}
                        sizes="(min-width: 1280px) 96px, 76px"
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="block size-full" aria-hidden="true" />
                    )}
                  </Link>

                  {/* Col 2: Name, variant, bulk prompt, discount labels */}
                  <div className="min-w-0 flex-1 xl:flex-none">
                    <h3 className="font-display w-full text-[1.05rem] leading-snug wrap-break-word">
                      <Link
                        href={productHref}
                        className="focus-visible:ring-ring hover:text-brand inline-block max-w-full rounded transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
                      >
                        {product.title}
                      </Link>
                    </h3>
                    {variantTitle ? (
                      <p className="type-mono-meta text-ink-faint mt-1 wrap-break-word">
                        {variantTitle}
                      </p>
                    ) : null}
                    {/* Unit price: visible on mobile below the name; hidden at xl where it appears in col 3 */}
                    <div className="mt-1 xl:hidden">
                      <Price
                        price={lineDisplayPricing.unitPrice}
                        compareAtPrice={lineDisplayPricing.unitCompareAtPrice}
                        size="sm"
                      />
                    </div>
                    {nextBulkDiscountPrompt ? (
                      <p className="type-body-sm text-gold-deep mt-2 wrap-break-word">
                        Buy {nextBulkDiscountPrompt.quantityNeeded} more and get{' '}
                        {formatPercent(nextBulkDiscountPrompt.discountPercent)}%
                        discount
                      </p>
                    ) : null}
                    {showDiscountAllocations ? (
                      <div className="mt-1.5 flex flex-col gap-1">
                        {line.discountAllocations.map((discount, index) => (
                          <p
                            key={`${discount.title ?? 'discount'}-${index}-name`}
                            className="type-mono-meta text-brand flex min-w-0 items-center gap-1"
                          >
                            <Check
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 wrap-break-word">
                              {getDiscountAllocationLabel(
                                discount,
                                line,
                                activeVolumeDiscountTier,
                                volumeDiscountTiersUnavailable,
                              )}
                            </span>
                            <span className="inline-flex shrink-0 gap-0.5 whitespace-nowrap">
                              <span aria-hidden="true">-</span>
                              <Price
                                price={discount.discountedAmount}
                                size="sm"
                              />
                            </span>
                          </p>
                        ))}
                        {orderDiscountShares.map((discount, index) => (
                          <p
                            key={`${discount.title ?? 'order-discount'}-${index}-order`}
                            className="type-mono-meta text-brand flex min-w-0 items-center gap-1"
                          >
                            <Check
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                            <span className="min-w-0 wrap-break-word">
                              {discount.title ?? 'Discount'}
                            </span>
                            <span className="inline-flex shrink-0 gap-0.5 whitespace-nowrap">
                              <span aria-hidden="true">-</span>
                              <Price
                                price={discount.discountedAmount}
                                size="sm"
                              />
                            </span>
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {/* Mobile: stepper + total inline */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 xl:hidden">
                      <CartLineActions
                        lineId={line.id}
                        maximumQuantity={getVariantMaximumQuantity(
                          line.merchandise,
                        )}
                        minimumQuantity={getVariantMinimumQuantity(
                          line.merchandise,
                        )}
                        productTitle={product.title}
                        quantity={line.quantity}
                        quantityIncrement={getVariantQuantityIncrement(
                          line.merchandise,
                        )}
                      />
                      <div className="ml-auto flex shrink-0 flex-col items-end gap-2">
                        <Price
                          price={lineDisplayPricing.totalPrice}
                          compareAtPrice={
                            lineDisplayPricing.totalCompareAtPrice
                          }
                          layout="stacked"
                          size="sm"
                          className="items-end"
                        />
                        {appliedBulkDiscountPercent ? (
                          <span className="type-caption text-ink-faint bg-paper-2 rounded-xs px-2.5 py-1 leading-none whitespace-nowrap">
                            {formatPercent(appliedBulkDiscountPercent)}%
                            discount applied
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {/* Remove: quiet text link under the line info per design .cart__remove */}
                    <CartLineRemove
                      lineId={line.id}
                      productTitle={product.title}
                    />
                  </div>

                  {/* Col 3: Unit price (desktop only) */}
                  <div className="hidden xl:block xl:pt-1">
                    <Price
                      price={lineDisplayPricing.unitPrice}
                      compareAtPrice={lineDisplayPricing.unitCompareAtPrice}
                      layout="stacked"
                      size="sm"
                    />
                  </div>

                  {/* Col 4: Quantity stepper (desktop only) */}
                  <div className="hidden xl:flex xl:justify-center xl:pt-0.5">
                    <CartLineActions
                      lineId={line.id}
                      maximumQuantity={getVariantMaximumQuantity(
                        line.merchandise,
                      )}
                      minimumQuantity={getVariantMinimumQuantity(
                        line.merchandise,
                      )}
                      productTitle={product.title}
                      quantity={line.quantity}
                      quantityIncrement={getVariantQuantityIncrement(
                        line.merchandise,
                      )}
                    />
                  </div>

                  {/* Col 5: Line total (desktop only) */}
                  <div className="hidden xl:block xl:pt-1 xl:text-right">
                    <Price
                      price={lineDisplayPricing.totalPrice}
                      compareAtPrice={lineDisplayPricing.totalCompareAtPrice}
                      layout="stacked"
                      size="sm"
                      className="items-end font-bold"
                    />
                    {appliedBulkDiscountPercent ? (
                      <span className="type-caption text-ink-faint bg-paper-2 mt-2 inline-flex rounded-xs px-2.5 py-1 leading-none whitespace-nowrap">
                        {formatPercent(appliedBulkDiscountPercent)}% discount
                        applied
                      </span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>

          {/* Packaging note */}
          <p className="type-caption text-ink-soft bg-brand-tint mt-6 rounded-md px-3 py-2.5 leading-snug">
            <span className="font-semibold">Note:</span> When ordering in sizes
            over 1kg, your package may not be packed in individual 1kg bags and
            will instead come in bulk packed bags (2kg 5kg 10kg etc)
          </p>

          {cartDisplayPricing.savings ? (
            <p
              className="type-body bg-ink text-paper mt-4 rounded-md px-4 py-3 text-center font-medium"
              role="status"
            >
              Congratulations! You saved{' '}
              <Price
                price={cartDisplayPricing.savings}
                size="md"
                className="text-paper"
              />{' '}
              {savingsAreAllBulk ? 'by buying in bulk!' : 'on this order!'}
            </p>
          ) : null}

          {/* Order notes, terms, and checkout actions */}
          <CartCheckoutForm
            accountEmail={accountEmail}
            accountContextState={accountContextState}
            cartIdPresent={Boolean(cart.id)}
            checkoutError={checkoutError}
          />
        </div>

        {/* Order summary sidebar */}
        <aside
          aria-label="Order summary"
          className="bg-card border-hairline rounded-lg border-t p-6 xl:sticky xl:top-24"
        >
          <h2 className="font-display text-ink text-2xl">Order summary</h2>
          <div className="border-hairline mt-5 space-y-3 border-t pt-5">
            <div className="type-body-sm flex justify-between gap-4">
              <span className="text-ink-soft">Items</span>
              <span
                className="text-ink max-w-full flex-wrap justify-end font-medium"
                role="status"
                aria-live="polite"
              >
                {itemCountLabel}
              </span>
            </div>
            {cartDisplayPricing.savings ? (
              <div className="type-body-sm flex justify-between gap-4">
                <span className="text-ink-soft">Total savings</span>
                <Price
                  price={cartDisplayPricing.savings}
                  size="sm"
                  className="text-brand font-semibold"
                />
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <span className="font-display text-ink shrink-0 text-xl">
                Grand total
              </span>
              <Price
                price={cartDisplayPricing.subtotalPrice}
                compareAtPrice={cartDisplayPricing.subtotalCompareAtPrice}
                size="lg"
                className="flex-wrap justify-end whitespace-nowrap"
              />
            </div>
          </div>

          <TrustSignalList layout="stacked" />
        </aside>
      </div>
    </>
  )
}
