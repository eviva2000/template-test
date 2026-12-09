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

export function orderTotalCents(items: readonly LineItem[]): number {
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
