import type { AuctionEndedEvent, AuctionUpdateEvent } from '../../../src/engine/types';
import type {
  AuctioneerSayEvent,
  BidCancelledEvent,
  Publisher,
} from '../../../src/engine/publisher';
import type {
  ChargeInput,
  StripeChargeResult,
  StripeCustomer,
  StripeGateway,
  StripePaymentMethod,
  StripeSetupIntent,
} from '../../../src/payments/stripe';
import { TEST_CARD_DECLINED, TEST_CARD_OK } from '../../../scripts/seed/users';

/** Publisher that records every broadcast instead of sending it (no sockets in these tests). */
export class RecordingPublisher implements Publisher {
  updates: AuctionUpdateEvent[] = [];
  ended: AuctionEndedEvent[] = [];
  said: AuctioneerSayEvent[] = [];
  cancelled: BidCancelledEvent[] = [];
  disconnected: number[] = [];

  /** Forgets everything recorded so far, so each test only sees its own broadcasts. */
  reset(): void {
    this.updates.length = 0;
    this.ended.length = 0;
    this.said.length = 0;
    this.cancelled.length = 0;
    this.disconnected.length = 0;
  }

  auctionUpdate(event: AuctionUpdateEvent): void {
    this.updates.push(event);
  }
  auctionEnded(event: AuctionEndedEvent): void {
    this.ended.push(event);
  }
  auctioneerSay(event: AuctioneerSayEvent): void {
    this.said.push(event);
  }
  bidCancelled(event: BidCancelledEvent): void {
    this.cancelled.push(event);
  }
  disconnectUser(userId: number): void {
    this.disconnected.push(userId);
  }
}

/**
 * Stripe replaced by an in-memory fake (P7.2, EV-P7-02, EC-P7-04): nothing here touches the network.
 * The demo "declining" test card always fails; every other card succeeds. Charges are idempotent per
 * key, like the real API.
 */
export class FakeStripe implements StripeGateway {
  readonly configured = true;
  readonly charges: ChargeInput[] = [];
  private readonly byKey = new Map<string, StripeChargeResult>();
  private customers = 0;

  /**
   * Clears recorded charges and the idempotency cache. The database ids restart at 1 for every test,
   * so a stale `payment_attempt:1` key would otherwise replay an earlier test's result.
   */
  reset(): void {
    this.charges.length = 0;
    this.byKey.clear();
    this.customers = 0;
  }

  async createCustomer(): Promise<StripeCustomer> {
    this.customers += 1;
    return { id: `cus_fake_${this.customers}` };
  }
  async attachPaymentMethod(): Promise<boolean> {
    return true;
  }
  async createSetupIntent(): Promise<StripeSetupIntent> {
    return {
      id: 'seti_fake',
      status: 'requires_payment_method',
      clientSecret: 'secret',
      paymentMethodId: null,
    };
  }
  async retrieveSetupIntent(id: string): Promise<StripeSetupIntent> {
    return { id, status: 'succeeded', clientSecret: null, paymentMethodId: TEST_CARD_OK };
  }
  async retrievePaymentMethod(id: string): Promise<StripePaymentMethod> {
    return { id, fingerprint: `fp_${id}`, last4: '4242', brand: 'visa' };
  }
  async charge(input: ChargeInput): Promise<StripeChargeResult> {
    const known = this.byKey.get(input.idempotencyKey);
    if (known) return known;
    this.charges.push(input);
    const n = this.charges.length;
    const result: StripeChargeResult =
      input.paymentMethodId === TEST_CARD_DECLINED
        ? { status: 'failed', id: `pi_fake_${n}`, failureMessage: 'Your card was declined.' }
        : { status: 'succeeded', id: `pi_fake_${n}`, failureMessage: null };
    this.byKey.set(input.idempotencyKey, result);
    return result;
  }
}
