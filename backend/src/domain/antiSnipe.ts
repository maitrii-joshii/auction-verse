export interface AntiSnipeState {
  endsAt: number;
  extensionCount: number;
}

export interface AntiSnipeResult extends AntiSnipeState {
  extended: boolean;
}

export function extendAuction(
  state: AntiSnipeState,
  now: number,
  windowMs = 30_000,
  maxExtensions = 10,
): AntiSnipeResult {
  if (
    !Number.isFinite(state.endsAt) ||
    !Number.isFinite(now) ||
    !Number.isFinite(windowMs) ||
    windowMs <= 0 ||
    !Number.isInteger(state.extensionCount) ||
    state.extensionCount < 0 ||
    !Number.isInteger(maxExtensions) ||
    maxExtensions < 0
  ) {
    throw new RangeError('invalid anti-sniping state or configuration');
  }

  if (
    now >= state.endsAt ||
    state.endsAt - now > windowMs ||
    state.extensionCount >= maxExtensions
  ) {
    return { ...state, extended: false };
  }

  return {
    endsAt: Math.max(state.endsAt, now + windowMs),
    extensionCount: state.extensionCount + 1,
    extended: true,
  };
}
