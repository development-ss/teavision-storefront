/**
 * @vitest-environment jsdom
 */
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CartCheckoutForm } from './checkout-form'

vi.mock('@/lib/analytics/client', () => ({
  dispatchClientAnalyticsEvent: vi.fn(),
}))

afterEach(() => {
  document.body.innerHTML = ''
})

function getTermsCheckbox(host: HTMLElement): HTMLInputElement {
  const checkbox = host.querySelector<HTMLInputElement>('input[name="terms"]')
  if (!checkbox) throw new Error('Terms checkbox not found')
  return checkbox
}

function getCheckoutButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Proceed to checkout"]',
  )
  if (!button) throw new Error('Check Out button not found')
  return button
}

function makePageShowEvent(persisted: boolean): Event {
  const event = new Event('pageshow')
  Object.defineProperty(event, 'persisted', { value: persisted })
  return event
}

async function renderHydratedForm(): Promise<HTMLElement> {
  const form = <CartCheckoutForm accountContextState={null} cartIdPresent />
  const host = document.createElement('div')
  host.innerHTML = renderToString(form)
  document.body.append(host)

  await act(async () => {
    hydrateRoot(host, form)
  })

  return host
}

describe('CartCheckoutForm', () => {
  it('links terms acceptance to the terms of service page', () => {
    const html = renderToStaticMarkup(
      <CartCheckoutForm accountContextState={null} cartIdPresent={true} />,
    )

    expect(html).toContain('href="/pages/terms-of-service"')
    expect(html).not.toContain('href="/pages/terms-conditions"')
  })

  it('shows a retryable error when order notes could not be saved', () => {
    const html = renderToStaticMarkup(
      <CartCheckoutForm
        accountContextState={null}
        cartIdPresent={true}
        checkoutError="note-update-failed"
      />,
    )

    expect(html).toContain('We could not save your order notes.')
    expect(html).toContain('role="alert"')
  })

  it('shows the Teavision confirmation email and Shop Pay clarification', () => {
    const html = renderToStaticMarkup(
      <CartCheckoutForm
        accountContextState="signed-in"
        accountEmail="giladianne@gmail.com"
        cartIdPresent={true}
      />,
    )

    expect(html).toContain('Order confirmation:')
    expect(html).toContain('giladianne@gmail.com')
    expect(html).toContain('Shop Pay may show a different email')
  })

  describe('after the browser Back button', () => {
    it('stops the browser from re-ticking the terms box on its own', () => {
      // Browsers restore a ticked box after Back unless autocomplete is off,
      // which left the box ticked while Check Out stayed disabled.
      const html = renderToStaticMarkup(
        <CartCheckoutForm accountContextState={null} cartIdPresent />,
      )

      expect(html).toMatch(
        /<input(?=[^>]*name="terms")(?=[^>]*autocomplete="off")[^>]*>/i,
      )
    })

    it('keeps checkout blocked until the terms box is ticked', async () => {
      const host = await renderHydratedForm()

      expect(getTermsCheckbox(host).checked).toBe(false)
      expect(getCheckoutButton(host).disabled).toBe(true)

      await act(async () => {
        getTermsCheckbox(host).click()
      })

      expect(getCheckoutButton(host).disabled).toBe(false)
    })

    it('clears the loading state when the page comes back from the back/forward cache', async () => {
      const host = await renderHydratedForm()

      await act(async () => {
        getTermsCheckbox(host).click()
      })
      expect(getCheckoutButton(host).disabled).toBe(false)

      const form = host.querySelector('form')
      form?.addEventListener('submit', (event) => event.preventDefault())
      await act(async () => {
        form?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
      })
      expect(getCheckoutButton(host).disabled).toBe(true)

      await act(async () => {
        window.dispatchEvent(makePageShowEvent(true))
      })

      expect(getTermsCheckbox(host).checked).toBe(true)
      expect(getCheckoutButton(host).disabled).toBe(false)
    })

    it('keeps the loading state on a normal page show', async () => {
      const host = await renderHydratedForm()

      await act(async () => {
        getTermsCheckbox(host).click()
      })
      const form = host.querySelector('form')
      form?.addEventListener('submit', (event) => event.preventDefault())
      await act(async () => {
        form?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        )
        window.dispatchEvent(makePageShowEvent(false))
      })

      expect(getCheckoutButton(host).disabled).toBe(true)
    })
  })
})
