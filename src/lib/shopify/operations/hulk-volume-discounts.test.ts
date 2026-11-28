import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}))

vi.mock('@/lib/shopify/env', () => ({
  getShopifyStoreDomain: vi.fn(() => 'teavision-test.myshopify.com'),
}))

vi.mock('@/lib/observability/logger', () => ({
  logEvent: vi.fn(),
}))

import { getShopifyStoreDomain } from '@/lib/shopify/env'

import {
  getHulkVolumeDiscountTiers,
  loadHulkVolumeDiscountTiers,
  parseHulkVolumeDiscountTiers,
} from './hulk-volume-discounts'

describe('Hulk volume discount offer parsing', () => {
  test('reads tiers from the active Function-app configuration', () => {
    expect(
      parseHulkVolumeDiscountTiers({
        charges_applied: true,
        eligible_offer: {
          main_offer_type: 'volume',
          discount_type: 'bulk_qty',
          offer_levels: '',
          fix_quantity_level: JSON.stringify([
            ['40', '15', '% Off', '', '0'],
            ['5', '5', '% Off', '', '0'],
            ['20', '12', '% Off', '', '0'],
            ['10', '10', '% Off', '', '0'],
          ]),
        },
      }),
    ).toEqual([
      { minimumQuantity: 5, discountPercent: 5 },
      { minimumQuantity: 10, discountPercent: 10 },
      { minimumQuantity: 20, discountPercent: 12 },
      { minimumQuantity: 40, discountPercent: 15 },
    ])
  })

  test('retains compatibility with the legacy offer-level field', () => {
    expect(
      parseHulkVolumeDiscountTiers({
        charges_applied: true,
        eligible_offer: {
          main_offer_type: 'volume',
          offer_levels: [['5', '5', '% Off']],
        },
      }),
    ).toEqual([{ minimumQuantity: 5, discountPercent: 5 }])
  })

  test('returns no tiers for inactive or non-percentage offers', () => {
    expect(
      parseHulkVolumeDiscountTiers({
        charges_applied: false,
        eligible_offer: {
          main_offer_type: 'volume',
          fix_quantity_level: [['5', '5', '% Off']],
        },
      }),
    ).toEqual([])

    expect(
      parseHulkVolumeDiscountTiers({
        charges_applied: true,
        eligible_offer: {
          main_offer_type: 'volume',
          fix_quantity_level: [['5', '10', 'Fixed price']],
        },
      }),
    ).toEqual([])
  })
})

describe('Hulk volume discount loading', () => {
  const product = {
    productId: 'gid://shopify/Product/1',
    variantIds: ['gid://shopify/ProductVariant/2'],
    collectionIds: [],
    tags: [],
  }
  const offer = {
    charges_applied: true,
    eligible_offer: {
      main_offer_type: 'volume',
      fix_quantity_level: [['5', '5', '% Off']],
    },
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.mocked(getShopifyStoreDomain).mockReturnValue(
      'teavision-test.myshopify.com',
    )
  })

  test('reports loaded tiers when Hulk answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(offer))),
    )

    await expect(loadHulkVolumeDiscountTiers(product)).resolves.toEqual({
      status: 'loaded',
      tiers: [{ minimumQuantity: 5, discountPercent: 5 }],
    })
    await expect(getHulkVolumeDiscountTiers(product)).resolves.toEqual([
      { minimumQuantity: 5, discountPercent: 5 },
    ])
  })

  test('reports a product without an offer as loaded with no tiers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ charges_applied: false })),
      ),
    )

    await expect(loadHulkVolumeDiscountTiers(product)).resolves.toEqual({
      status: 'loaded',
      tiers: [],
    })
  })

  test('reports unavailable when Hulk fails, and no tiers to older callers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    )
    await expect(loadHulkVolumeDiscountTiers(product)).resolves.toEqual({
      status: 'unavailable',
    })
    await expect(getHulkVolumeDiscountTiers(product)).resolves.toEqual([])

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      }),
    )
    await expect(loadHulkVolumeDiscountTiers(product)).resolves.toEqual({
      status: 'unavailable',
    })
  })

  test('reports unavailable when the store domain is not configured', async () => {
    vi.mocked(getShopifyStoreDomain).mockReturnValue(undefined)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadHulkVolumeDiscountTiers(product)).resolves.toEqual({
      status: 'unavailable',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
