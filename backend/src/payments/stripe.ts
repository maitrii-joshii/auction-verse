/**
 * Minimal Stripe client for test mode (P6.1 – P6.3, §7.8). Like the Groq client, it talks to the REST
 * API directly over `fetch` instead of pulling in the SDK: the surface we need is tiny, and it keeps
 * the dependency footprint minimal. Every call is bounded by a timeout and returns null on a network
 * error, so an unreachable Stripe is handled as a payment failure (EC-P6-12).
 *
 * No webhooks are needed locally: the off-session PaymentIntent uses `confirm=true` and returns the
 * result synchronously (§7.8).
 */

export interface StripeCustomer {
  id: string;
}

export interface StripeSetupIntent {
  id: string;
  status: string;
  clientSecret: string | null;
  /** Present once the intent succeeded and a payment method is attached. */
  paymentMethodId: string | null;
}

export interface StripePaymentMethod {
  id: string;
  fingerprint: string | null;
  last4: string | null;
  brand: string | null;
}

export interface StripeChargeResult {
  /** `succeeded` on success; `failed` for a decline or any other non-success status. */
  status: 'succeeded' | 'failed';
  /** The PaymentIntent id, when Stripe created one. */
  id: string | null;
  failureMessage: string | null;
}

export interface ChargeInput {
  amount: number;
  customerId: string;
  paymentMethodId: string;
  /** Stripe idempotency key `payment_attempt:{id}` (OP-6). */
  idempotencyKey: string;
  description?: string;
}

/** The port the payment service depends on; a fake implementation is used in tests (EV-P6-16). */
export interface StripeGateway {
  readonly configured: boolean;
  createCustomer(email: string, idempotencyKey?: string): Promise<StripeCustomer | null>;
  attachPaymentMethod(customerId: string, paymentMethodId: string): Promise<boolean>;
  createSetupIntent(customerId: string): Promise<StripeSetupIntent | null>;
  retrieveSetupIntent(id: string): Promise<StripeSetupIntent | null>;
  retrievePaymentMethod(id: string): Promise<StripePaymentMethod | null>;
  charge(input: ChargeInput): Promise<StripeChargeResult | null>;
}

export interface StripeOptions {
  apiKey: string | undefined;
  baseUrl: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

interface StripeError {
  type?: string;
  message?: string;
  payment_intent?: { id?: string; status?: string } | string;
}

export class StripeClient implements StripeGateway {
  constructor(private readonly opts: StripeOptions) {}

  get configured(): boolean {
    return typeof this.opts.apiKey === 'string' && this.opts.apiKey.trim() !== '';
  }

  async createCustomer(email: string, idempotencyKey?: string): Promise<StripeCustomer | null> {
    const body = await this.request('POST', '/v1/customers', { email }, idempotencyKey);
    const id = typeof body?.id === 'string' ? body.id : null;
    return id ? { id } : null;
  }

  async attachPaymentMethod(customerId: string, paymentMethodId: string): Promise<boolean> {
    const body = await this.request(
      'POST',
      `/v1/payment_methods/${encodeURIComponent(paymentMethodId)}/attach`,
      { customer: customerId },
    );
    return typeof body?.id === 'string';
  }

  async createSetupIntent(customerId: string): Promise<StripeSetupIntent | null> {
    // No `payment_method_types`: current Stripe API versions reject it and manage the enabled
    // payment methods from the Dashboard (dynamic payment methods). `usage: off_session` keeps the
    // saved method usable for the later off-session winner charge.
    const body = await this.request('POST', '/v1/setup_intents', {
      customer: customerId,
      usage: 'off_session',
    });
    return toSetupIntent(body);
  }

  async retrieveSetupIntent(id: string): Promise<StripeSetupIntent | null> {
    const body = await this.request('GET', `/v1/setup_intents/${encodeURIComponent(id)}`, {
      'expand[]': 'payment_method',
    });
    return toSetupIntent(body);
  }

  async retrievePaymentMethod(id: string): Promise<StripePaymentMethod | null> {
    const body = await this.request('GET', `/v1/payment_methods/${encodeURIComponent(id)}`);
    if (!body || typeof body.id !== 'string') return null;
    const card = (body.card ?? {}) as { fingerprint?: string; last4?: string; brand?: string };
    return {
      id: body.id,
      fingerprint: card.fingerprint ?? null,
      last4: card.last4 ?? null,
      brand: card.brand ?? null,
    };
  }

  async charge(input: ChargeInput): Promise<StripeChargeResult | null> {
    const params: Record<string, string> = {
      amount: String(input.amount),
      currency: 'usd',
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      off_session: 'true',
      confirm: 'true',
    };
    if (input.description) params.description = input.description;

    const res = await this.send('POST', '/v1/payment_intents', params, input.idempotencyKey);
    if (res === null) return null; // network error / timeout → treated as a failure by the caller

    if (res.ok) {
      const status = typeof res.body.status === 'string' ? res.body.status : '';
      return {
        status: status === 'succeeded' ? 'succeeded' : 'failed',
        id: typeof res.body.id === 'string' ? res.body.id : null,
        failureMessage:
          status === 'succeeded' ? null : `PaymentIntent status: ${status || 'unknown'}`,
      };
    }

    // A decline comes back as an error; keep the PaymentIntent id when Stripe created one.
    const err = res.body.error as StripeError | undefined;
    const pi = err?.payment_intent;
    const id = typeof pi === 'string' ? pi : (pi?.id ?? null);
    return { status: 'failed', id, failureMessage: err?.message ?? 'Payment failed' };
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    params?: Record<string, string>,
    idempotencyKey?: string,
  ): Promise<Record<string, unknown> | null> {
    const res = await this.send(method, path, params, idempotencyKey);
    return res?.ok ? res.body : null;
  }

  private async send(
    method: 'GET' | 'POST',
    path: string,
    params?: Record<string, string>,
    idempotencyKey?: string,
  ): Promise<{ ok: boolean; body: Record<string, unknown> } | null> {
    if (!this.configured) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const query = params ? new URLSearchParams(params).toString() : '';
      const url = `${this.opts.baseUrl.replace(/\/+$/, '')}${path}${
        method === 'GET' && query ? `?${query}` : ''
      }`;
      const headers: Record<string, string> = { authorization: `Bearer ${this.opts.apiKey}` };
      if (method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';
      if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;

      const res = await fetch(url, {
        method,
        headers,
        body: method === 'POST' ? query : undefined,
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok, body };
    } catch {
      // Missing key, timeout, network error, invalid JSON: callers treat this as a failure.
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
}

function toSetupIntent(body: Record<string, unknown> | null): StripeSetupIntent | null {
  if (!body || typeof body.id !== 'string') return null;
  const pm = body.payment_method;
  const paymentMethodId =
    typeof pm === 'string'
      ? pm
      : pm && typeof pm === 'object'
        ? ((pm as { id?: string }).id ?? null)
        : null;
  return {
    id: body.id,
    status: typeof body.status === 'string' ? body.status : '',
    clientSecret: typeof body.client_secret === 'string' ? body.client_secret : null,
    paymentMethodId,
  };
}

