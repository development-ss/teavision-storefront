/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  makeCart,
  makeCartDiscountAllocation,
  makeCartLine,
  makeDiscountAllocation,
} from '@/tests/fixtures/shopify/cart'
import { makeMoney } from '@/tests/fixtures/shopify/money'

import { CartView } from './view'

vi.mock('@/lib/cart/actions', () => ({
  cartLineFormAction: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}))

function getTextContent(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('CartView', () => {
  it('shows original and discounted unit and line totals for bulk discounted lines', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('1382.10'),
            totalAmount: makeMoney('1382.10'),
          },
          lines: [
            makeCartLine({
              quantity: 40,
              cost: {
                amountPerQuantity: makeMoney('40.65'),
                compareAtAmountPerQuantity: null,
                subtotalAmount: makeMoney('1626.00'),
                totalAmount: makeMoney('1382.10'),
              },
              discountAllocations: [
                makeDiscountAllocation({
                  title: 'Bulk discount',
                  discountedAmount: makeMoney('243.90'),
                }),
              ],
              merchandise: {
                ...makeCartLine().merchandise,
                title: '250g/box',
                product: {
                  ...makeCartLine().merchandise.product,
                  title: 'Bulk Eligible Tea',
                },
              },
            }),
          ],
        })}
        volumeDiscountTiersByHandle={{
          'test-standard-tea': [{ minimumQuantity: 40, discountPercent: 15 }],
        }}
      />,
    )

    expect(html).toContain('Price/kg')
    expect(html).toContain('Quantity/kg')
    expect(html).toContain('aria-label="Was $40.65"')
    expect(html).toContain('aria-label="Now $34.55"')
    expect(html).toContain('aria-label="Was $1,626.00"')
    expect(html).toContain('aria-label="Now $1,382.10"')
    expect(html).toContain('value="40"')
    expect(html).toContain('Remove')
    expect(getTextContent(html)).toContain(
      'Congratulations! You saved $243.90 by buying in bulk!',
    )
    expect(html).toContain('>Total savings</span>')
    expect(getTextContent(html).match(/\$243\.90/g)).toHaveLength(2)
    expect(getTextContent(html).match(/15% discount applied/g)).toHaveLength(2)
    expect(getTextContent(html)).toContain(
      'Ethically &amp; Sustainably Sourced',
    )

    expect(html).not.toContain('Bulk discount')
  })

  it('prompts for the next native price break without replacing Shopify cart prices', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('624.92'),
            totalAmount: makeMoney('624.92'),
          },
          lines: [
            makeCartLine({
              quantity: 34,
              cost: {
                amountPerQuantity: makeMoney('18.38'),
                compareAtAmountPerQuantity: null,
                subtotalAmount: makeMoney('624.92'),
                totalAmount: makeMoney('624.92'),
              },
              discountAllocations: [],
              merchandise: {
                ...makeCartLine().merchandise,
                title: '250g',
                quantityPriceBreaks: [
                  {
                    minimumQuantity: 30,
                    price: makeMoney('16.17'),
                  },
                  {
                    minimumQuantity: 40,
                    price: makeMoney('15.62'),
                  },
                ],
                product: {
                  ...makeCartLine().merchandise.product,
                  title: 'Organic Raw Sticky Chai',
                },
              },
            }),
          ],
        })}
      />,
    )

    expect(html).toContain('Buy 6 more and get 15% discount')
    const productHeadingClass =
      html.match(
        /<h3 class="([^"]+)"><a[^>]*>Organic Raw Sticky Chai<\/a><\/h3>/,
      )?.[1] ?? ''

    expect(productHeadingClass.split(' ')).toEqual(
      expect.arrayContaining([
        'font-display',
        'text-[1.05rem]',
        'w-full',
        'leading-snug',
        'wrap-break-word',
      ]),
    )
    expect(html).toContain('font-sans')
    expect(html).not.toContain('font-display tabular-nums')
    expect(html).not.toContain('line-clamp-2')
    expect(getTextContent(html)).toContain('$18.38')
    expect(getTextContent(html)).toContain('$624.92')
    expect(html).not.toContain('$16.17')
    expect(html).not.toContain('$549.93')
    expect(html).not.toContain('Congratulations! You saved')
    expect(html).not.toContain('Total savings')
    expect(html).not.toContain('Bulk pricing estimated')
  })

  it('prompts for the next tier from the configured Hulk offer', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('54.50'),
            totalAmount: makeMoney('54.50'),
          },
          lines: [
            makeCartLine({
              quantity: 5,
              cost: {
                amountPerQuantity: makeMoney('10.90'),
                compareAtAmountPerQuantity: null,
                subtotalAmount: makeMoney('57.35'),
                totalAmount: makeMoney('54.50'),
              },
              merchandise: {
                ...makeCartLine().merchandise,
                quantityPriceBreaks: [],
                product: {
                  ...makeCartLine().merchandise.product,
                  handle: 'black-assam-op1',
                  title: 'Organic Black Assam Tea (OP1)',
                },
              },
            }),
          ],
        })}
        volumeDiscountTiersByHandle={{
          'black-assam-op1': [
            { minimumQuantity: 5, discountPercent: 5 },
            { minimumQuantity: 10, discountPercent: 10 },
            { minimumQuantity: 20, discountPercent: 12 },
            { minimumQuantity: 40, discountPercent: 15 },
          ],
        }}
      />,
    )

    expect(html).toContain('Buy 5 more and get 10% discount')
  })

  it('does not present a discount when Shopify returns no price break', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('203.25'),
            totalAmount: makeMoney('203.25'),
          },
          lines: [
            makeCartLine({
              quantity: 5,
              cost: {
                amountPerQuantity: makeMoney('40.65'),
                compareAtAmountPerQuantity: null,
                subtotalAmount: makeMoney('203.25'),
                totalAmount: makeMoney('203.25'),
              },
              discountAllocations: [],
              merchandise: {
                ...makeCartLine().merchandise,
                price: makeMoney('40.65'),
                quantityPriceBreaks: [],
                product: {
                  ...makeCartLine().merchandise.product,
                  title: '2003Y Mini Ripe Pu-erh Tea Brick (250g/box)',
                },
              },
            }),
          ],
        })}
      />,
    )

    expect(html).toContain('value="5"')
    expect(getTextContent(html)).toContain('$40.65')
    expect(getTextContent(html)).toContain('$203.25')
    expect(html).not.toContain('$38.62')
    expect(html).not.toContain('$193.09')
    expect(html).not.toContain('$10.16')
    expect(html).not.toContain('Congratulations! You saved')
    expect(html).not.toContain('Total savings')
  })

  it('keeps non-bulk discount labels visible when a line has discounted totals', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('100.00'),
            totalAmount: makeMoney('90.00'),
          },
          lines: [
            makeCartLine({
              quantity: 4,
              cost: {
                amountPerQuantity: makeMoney('25.00'),
                compareAtAmountPerQuantity: null,
                subtotalAmount: makeMoney('100.00'),
                totalAmount: makeMoney('90.00'),
              },
              discountAllocations: [
                makeDiscountAllocation({
                  title: 'Welcome discount',
                  discountedAmount: makeMoney('10.00'),
                }),
              ],
            }),
          ],
        })}
      />,
    )

    expect(html).toContain('Welcome discount')
    expect(html).not.toContain('discount applied')
    expect(html).toContain('aria-label="Was $100.00"')
    expect(html).toContain('aria-label="Now $90.00"')
  })

  describe('Hulk offers whose name does not say bulk', () => {
    const tiers = [
      { minimumQuantity: 5, discountPercent: 5 },
      { minimumQuantity: 10, discountPercent: 10 },
      { minimumQuantity: 20, discountPercent: 12 },
      { minimumQuantity: 40, discountPercent: 15 },
    ]

    function renderLine(
      discountAllocations: ReturnType<typeof makeDiscountAllocation>[],
      totalAmount: string,
    ): string {
      return renderToStaticMarkup(
        <CartView
          cart={makeCart({
            cost: {
              subtotalAmount: makeMoney('621.56'),
              totalAmount: makeMoney(totalAmount),
            },
            lines: [
              makeCartLine({
                quantity: 41,
                cost: {
                  amountPerQuantity: makeMoney('15.16'),
                  compareAtAmountPerQuantity: null,
                  subtotalAmount: makeMoney('621.56'),
                  totalAmount: makeMoney(totalAmount),
                },
                discountAllocations,
              }),
            ],
          })}
          volumeDiscountTiersByHandle={{ 'test-standard-tea': tiers }}
        />,
      )
    }

    it('shows the tier percent instead of the offer name', () => {
      const html = renderLine(
        [
          makeDiscountAllocation({
            title: 'perItem',
            discountedAmount: makeMoney('93.07'),
          }),
        ],
        '528.49',
      )

      expect(getTextContent(html).match(/15% discount applied/g)).toHaveLength(
        2,
      )
      expect(html).not.toContain('perItem')
    })

    it('labels the bulk discount by percent when listed beside another discount', () => {
      const html = renderLine(
        [
          makeDiscountAllocation({
            title: 'perItem',
            discountedAmount: makeMoney('93.07'),
          }),
          makeDiscountAllocation({
            title: 'Welcome discount',
            discountedAmount: makeMoney('10.00'),
          }),
        ],
        '518.49',
      )

      expect(getTextContent(html)).toContain('15% bulk discount')
      expect(html).toContain('Welcome discount')
      expect(html).not.toContain('perItem')
    })

    it('does not treat a discount as the bulk discount because of its name', () => {
      const html = renderLine(
        [
          makeDiscountAllocation({
            title: 'Bulk buy promo',
            discountedAmount: makeMoney('31.08'),
          }),
        ],
        '590.48',
      )

      expect(html).toContain('Bulk buy promo')
      expect(html).not.toContain('discount applied')
    })

    it('still shows a discount code when the Hulk tiers could not load', () => {
      const html = renderToStaticMarkup(
        <CartView
          cart={makeCart({
            cost: {
              subtotalAmount: makeMoney('518.49'),
              totalAmount: makeMoney('518.49'),
            },
            lines: [
              makeCartLine({
                quantity: 41,
                cost: {
                  amountPerQuantity: makeMoney('15.16'),
                  compareAtAmountPerQuantity: null,
                  subtotalAmount: makeMoney('621.56'),
                  totalAmount: makeMoney('518.49'),
                },
                discountAllocations: [
                  makeDiscountAllocation({
                    title: 'perItem',
                    discountedAmount: makeMoney('93.07'),
                  }),
                  makeDiscountAllocation({
                    kind: 'code',
                    title: 'WELCOME10',
                    discountedAmount: makeMoney('10.00'),
                  }),
                ],
              }),
            ],
          })}
          volumeDiscountTiersByHandle={{ 'test-standard-tea': null }}
        />,
      )
      const text = getTextContent(html)

      expect(text).toContain('WELCOME10-$10.00')
      expect(text).toContain('Discount-$93.07')
      expect(html).not.toMatch(/peritem/i)
    })

    it('keeps the name of a discount that does not match the tier amount', () => {
      const html = renderLine(
        [
          makeDiscountAllocation({
            title: 'Spring sale',
            discountedAmount: makeMoney('31.08'),
          }),
        ],
        '590.48',
      )

      expect(html).toContain('Spring sale')
      expect(html).not.toContain('bulk discount')
      expect(html).not.toContain('discount applied')
    })
  })

  describe('order-level discounts combined with Hulk bulk discounts', () => {
    const tiers = [
      { minimumQuantity: 5, discountPercent: 5 },
      { minimumQuantity: 10, discountPercent: 10 },
      { minimumQuantity: 20, discountPercent: 12 },
    ]

    // Live Shopify numbers for Darjeeling 100g x10, Apple Pieces x5 and
    // Organic Spicy Masala Chai x5 with the Hulk "perItem" offer applied.
    const liveLines = [
      {
        id: 'gid://shopify/CartLine/darjeeling',
        handle: 'moonlight-oolong-tea',
        title: 'Superior First Flush Darjeeling Moonlight Oolong Tea',
        quantity: 10,
        unit: '52.32',
        subtotal: '523.20',
        total: '470.90',
        bulk: '52.30',
      },
      {
        id: 'gid://shopify/CartLine/apple',
        handle: 'apple-pieces',
        title: 'Apple Pieces',
        quantity: 5,
        unit: '87.47',
        subtotal: '437.35',
        total: '415.50',
        bulk: '21.85',
      },
      {
        id: 'gid://shopify/CartLine/masala',
        handle: 'organic-masala-chai',
        title: 'Organic Spicy Masala Chai',
        quantity: 5,
        unit: '52.06',
        subtotal: '260.30',
        total: '247.30',
        bulk: '13.00',
      },
    ]

    function renderCart({
      orderDiscounts,
      cartTotal,
      tiersState = 'loaded',
    }: {
      orderDiscounts: ReturnType<typeof makeCartDiscountAllocation>[]
      cartTotal: string
      tiersState?: 'loaded' | 'unavailable'
    }): string {
      return renderToStaticMarkup(
        <CartView
          cart={makeCart({
            cost: {
              subtotalAmount: makeMoney('1133.70'),
              totalAmount: makeMoney(cartTotal),
            },
            discountAllocations: orderDiscounts,
            lines: liveLines.map((line) =>
              makeCartLine({
                id: line.id,
                quantity: line.quantity,
                cost: {
                  amountPerQuantity: makeMoney(line.unit),
                  compareAtAmountPerQuantity: null,
                  subtotalAmount: makeMoney(line.subtotal),
                  totalAmount: makeMoney(line.total),
                },
                discountAllocations: [
                  makeDiscountAllocation({
                    title: 'perItem',
                    discountedAmount: makeMoney(line.bulk),
                  }),
                ],
                merchandise: {
                  ...makeCartLine().merchandise,
                  product: {
                    ...makeCartLine().merchandise.product,
                    handle: line.handle,
                    title: line.title,
                  },
                },
              }),
            ),
          })}
          volumeDiscountTiersByHandle={Object.fromEntries(
            liveLines.map((line) => [
              line.handle,
              tiersState === 'loaded' ? tiers : null,
            ]),
          )}
        />,
      )
    }

    it("keeps today's bulk-only cart exactly as Shopify checkout shows it", () => {
      const html = renderCart({ orderDiscounts: [], cartTotal: '1133.70' })
      const text = getTextContent(html)

      expect(html).toContain('aria-label="Was $523.20"')
      expect(html).toContain('aria-label="Now $470.90"')
      expect(html).toContain('aria-label="Was $437.35"')
      expect(html).toContain('aria-label="Now $415.50"')
      expect(html).toContain('aria-label="Was $260.30"')
      expect(html).toContain('aria-label="Now $247.30"')
      expect(html).toContain('aria-label="Was $1,220.85"')
      expect(html).toContain('aria-label="Now $1,133.70"')
      expect(text).toContain(
        'Congratulations! You saved $87.15 by buying in bulk!',
      )
      expect(text.match(/10% discount applied/g)).toHaveLength(2)
      expect(text.match(/5% discount applied/g)).toHaveLength(4)
      expect(html).not.toMatch(/peritem/i)
    })

    it('spreads a whole-order discount across the lines with strikeout prices', () => {
      const html = renderCart({
        orderDiscounts: [
          makeCartDiscountAllocation({
            title: 'Black Friday 10%',
            discountedAmount: makeMoney('113.37'),
          }),
        ],
        cartTotal: '1020.33',
      })
      const text = getTextContent(html)

      // Each line: original total struck out, price after both discounts.
      expect(html).toContain('aria-label="Was $523.20"')
      expect(html).toContain('aria-label="Now $423.81"')
      expect(html).toContain('aria-label="Was $437.35"')
      expect(html).toContain('aria-label="Now $373.95"')
      expect(html).toContain('aria-label="Was $260.30"')
      expect(html).toContain('aria-label="Now $222.57"')
      // Unit prices follow the line totals.
      expect(html).toContain('aria-label="Was $52.32"')
      expect(html).toContain('aria-label="Now $42.38"')

      // Each line lists its share of the order discount.
      expect(text).toContain('Black Friday 10%-$47.09')
      expect(text).toContain('Black Friday 10%-$41.55')
      expect(text).toContain('Black Friday 10%-$24.73')
      expect(text).toContain('10% bulk discount-$52.30')
      expect(text).toContain('5% bulk discount-$21.85')

      // Totals match Shopify: $87.15 bulk + $113.37 order discount.
      expect(html).toContain('aria-label="Was $1,220.85"')
      expect(html).toContain('aria-label="Now $1,020.33"')
      expect(text).toContain(
        'Congratulations! You saved $200.52 on this order!',
      )
      expect(html).not.toMatch(/peritem/i)
    })

    it('makes the line shares add up to the order discount to the cent', () => {
      const html = renderCart({
        orderDiscounts: [
          makeCartDiscountAllocation({
            title: '$10 off',
            discountedAmount: makeMoney('10.00'),
          }),
        ],
        cartTotal: '1123.70',
      })
      const text = getTextContent(html)

      expect(text).toContain('$10 off-$4.15')
      expect(text).toContain('$10 off-$3.67')
      expect(text).toContain('$10 off-$2.18')
      // 466.75 + 411.83 + 245.12 = 1,123.70, the Shopify grand total.
      expect(html).toContain('aria-label="Now $466.75"')
      expect(html).toContain('aria-label="Now $411.83"')
      expect(html).toContain('aria-label="Now $245.12"')
      expect(html).toContain('aria-label="Now $1,123.70"')
    })

    it('never prints an automatic discount name when the Hulk tiers could not load', () => {
      const html = renderCart({
        orderDiscounts: [
          makeCartDiscountAllocation({
            title: 'Black Friday 10%',
            discountedAmount: makeMoney('113.37'),
          }),
        ],
        cartTotal: '1020.33',
        tiersState: 'unavailable',
      })
      const text = getTextContent(html)

      expect(html).not.toMatch(/peritem/i)
      expect(text).toContain('Discount-$52.30')
      expect(text).not.toContain('bulk discount')
      // Prices and totals still come straight from Shopify.
      expect(html).toContain('aria-label="Now $423.81"')
      expect(html).toContain('aria-label="Now $1,020.33"')
    })

    it('keeps product prices unchanged by a shipping discount', () => {
      const html = renderCart({
        orderDiscounts: [
          makeCartDiscountAllocation({
            title: 'Free shipping',
            targetType: 'shipping-line',
            discountedAmount: makeMoney('15.00'),
          }),
        ],
        cartTotal: '1133.70',
      })
      const text = getTextContent(html)

      expect(html).toContain('aria-label="Now $470.90"')
      expect(html).toContain('aria-label="Now $415.50"')
      expect(html).toContain('aria-label="Now $247.30"')
      expect(html).toContain('aria-label="Now $1,133.70"')
      expect(text).not.toContain('Free shipping')
      expect(text).toContain(
        'Congratulations! You saved $87.15 by buying in bulk!',
      )
    })
  })

  it('renders compare-at prices with legible styling (not 10px invisible text)', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('1626.00'),
            totalAmount: makeMoney('1382.10'),
          },
          lines: [
            makeCartLine({
              quantity: 40,
              cost: {
                amountPerQuantity: makeMoney('34.55'),
                compareAtAmountPerQuantity: makeMoney('40.65'),
                subtotalAmount: makeMoney('1626.00'),
                totalAmount: makeMoney('1382.10'),
              },
              discountAllocations: [],
            }),
          ],
        })}
      />,
    )

    // Compare-at price must be present
    expect(html).toContain('aria-label="Was $40.65"')
    // Must NOT be styled with the invisible 10px faint treatment
    expect(html).not.toContain('text-[10px]')
    // Must use legible display size (text-sm = 14px minimum)
    expect(html).toContain('text-sm')
  })

  it('renders cart line rows with desktop grid classes matching the table header', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('100.00'),
            totalAmount: makeMoney('100.00'),
          },
          lines: [makeCartLine({ quantity: 2 })],
        })}
      />,
    )

    // The <li> rows must use the same 5-column grid as the header at xl.
    // We check that the grid template appears twice: once in the header and once per row.
    const gridPattern = 'xl:grid-cols-[6rem_minmax(0,1fr)_7rem_10rem_7rem]'
    const occurrences = html.split(gridPattern).length - 1
    expect(occurrences).toBeGreaterThanOrEqual(2)
  })

  it('explains guest checkout while keeping checkout available', () => {
    const html = renderToStaticMarkup(
      <CartView cart={makeCart()} accountContextState="guest" />,
    )

    expect(getTextContent(html)).toContain(
      'Checking out as a guest. Sign in to use saved addresses and view orders.',
    )
    expect(html).toContain('href="/account/login?returnTo=/cart"')
    expect(html).toContain('Sign in to use saved addresses')
    expect(html).toContain('aria-label="Proceed to checkout"')
  })
  it('keeps notes and terms with a single checkout control', () => {
    const html = renderToStaticMarkup(
      <CartView
        cart={makeCart({
          cost: {
            subtotalAmount: makeMoney('100.00'),
            totalAmount: makeMoney('100.00'),
          },
          lines: [makeCartLine({ quantity: 2 })],
        })}
      />,
    )

    const checkoutControlPattern =
      /<(?:a|button)(?=[^>]*aria-label="Proceed to checkout")[^>]*>/g

    expect(html).toContain('aria-label="Order notes"')
    expect(html).toContain('Terms of Service')
    expect(html).toContain('href="/pages/terms-of-service"')
    expect(html.match(checkoutControlPattern)).toHaveLength(1)
    expect(html).toContain('Check Out')
    expect(html).not.toContain('>Checkout</a>')
    expect(html).not.toContain('Free freight')
  })
})
