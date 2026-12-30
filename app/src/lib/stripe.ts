/**
 * Minimal Stripe.js loader for the /wallet page (P6.1). Instead of pulling in `@stripe/stripe-js`,
 * we load Stripe.js from its CDN on demand and declare only the tiny surface we use (Stripe Elements
 * card + `confirmCardSetup`). When there is no publishable key the page never loads it.
 */

export interface StripeCardChangeEvent {
  error?: { message?: string };
  complete: boolean;
}

export interface StripeCardElement {
  mount(element: HTMLElement): void;
  destroy(): void;
  clear(): void;
  /** `ready` fires once the element is mounted and usable; `change` reports validation state. */
  on(event: 'ready', handler: () => void): void;
  on(event: 'change', handler: (event: StripeCardChangeEvent) => void): void;
}

export interface StripeElements {
  create(type: 'card', options?: Record<string, unknown>): StripeCardElement;
}

export interface StripeInstance {
  elements(): StripeElements;
  confirmCardSetup(
    clientSecret: string,
    data: { payment_method: { card: StripeCardElement } },
  ): Promise<{ error?: { message?: string }; setupIntent?: { id: string } }>;
}

declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeInstance;
  }
}

const STRIPE_JS_URL = 'https://js.stripe.com/v3/';
let loading: Promise<void> | null = null;

/** Loads Stripe.js once. Rejects if the CDN is unreachable. */
export function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = STRIPE_JS_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load Stripe.js'));
    document.head.appendChild(script);
  });
  return loading;
}

export function getStripe(publishableKey: string): StripeInstance {
  if (!window.Stripe) throw new Error('Stripe.js is not loaded');
  return window.Stripe(publishableKey);
}
