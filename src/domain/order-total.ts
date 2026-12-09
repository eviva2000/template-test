/**
 * Order totals are computed in integer cents so no floating-point rounding
 * ever reaches money. Inputs that are not safe non-negative integers are
 * rejected rather than silently rounded.
 */
export type LineItem = {
  unitPriceCents: number;
  quantity: number;
};

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
}

/**
 * A percentage-off discount code. `percentOff` is a whole number from 0 to
 * 100 so the discount itself never needs floating-point arithmetic.
 */
export type DiscountCode = {
  code: string;
  percentOff: number;
};

/**
 * Applies a percentage discount to a total in integer cents.
 *
 * The discount amount is rounded to the nearest cent, with half a cent
 * rounding up (in the customer's favour). The arithmetic runs in BigInt so
 * `totalCents * percentOff` cannot lose precision for large totals. The
 * result is never below zero: percentages above 100 are rejected rather than
 * clamped, because they indicate a misconfigured code.
 */
export function applyPercentOffCents(totalCents: number, percentOff: number): number {
  assertNonNegativeInteger(totalCents, "totalCents");
  assertNonNegativeInteger(percentOff, "percentOff");
  if (percentOff > 100) {
    throw new RangeError(`percentOff must be at most 100, got ${percentOff}`);
  }
  const discount = (BigInt(totalCents) * BigInt(percentOff) + 50n) / 100n;
  const discounted = BigInt(totalCents) - discount;
  return Number(discounted > 0n ? discounted : 0n);
}

export function orderTotalCents(
  items: readonly LineItem[],
  discount?: DiscountCode,
): number {
  const subtotal = subtotalCents(items);
  return discount ? applyPercentOffCents(subtotal, discount.percentOff) : subtotal;
}

function subtotalCents(items: readonly LineItem[]): number {
  let total = 0;
  for (const [index, item] of items.entries()) {
    assertNonNegativeInteger(item.unitPriceCents, `items[${index}].unitPriceCents`);
    assertNonNegativeInteger(item.quantity, `items[${index}].quantity`);
    total += item.unitPriceCents * item.quantity;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError("order total exceeds the safe integer range");
    }
  }
  return total;
}

export function formatCents(cents: number): string {
  assertNonNegativeInteger(cents, "cents");
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  return `$${whole}.${fraction}`;
}
