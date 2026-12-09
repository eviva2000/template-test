import { describe, expect, it } from "vitest";
import { formatCents, orderTotalCents } from "./order-total";

describe("orderTotalCents", () => {
  it("returns 0 for an empty order", () => {
    expect(orderTotalCents([])).toBe(0);
  });

  it("sums multiple line items", () => {
    expect(
      orderTotalCents([
        { unitPriceCents: 1000, quantity: 1 },
        { unitPriceCents: 250, quantity: 1 },
        { unitPriceCents: 1, quantity: 1 },
      ]),
    ).toBe(1251);
  });

  it("multiplies the unit price by a quantity greater than one", () => {
    expect(orderTotalCents([{ unitPriceCents: 199, quantity: 3 }])).toBe(597);
  });

  it("combines several items with quantities greater than one", () => {
    expect(
      orderTotalCents([
        { unitPriceCents: 1250, quantity: 2 },
        { unitPriceCents: 399, quantity: 4 },
      ]),
    ).toBe(4096);
  });

  it("does not drift the way floating-point dollars would", () => {
    // 0.1 + 0.2 !== 0.3 in floats; in cents it is exact.
    expect(
      orderTotalCents([
        { unitPriceCents: 10, quantity: 1 },
        { unitPriceCents: 20, quantity: 1 },
      ]),
    ).toBe(30);
  });

  it.each([
    [{ unitPriceCents: 1.5, quantity: 1 }],
    [{ unitPriceCents: -1, quantity: 1 }],
    [{ unitPriceCents: 100, quantity: 0.5 }],
    [{ unitPriceCents: 100, quantity: -2 }],
    [{ unitPriceCents: Number.NaN, quantity: 1 }],
  ])("rejects invalid line item %o", (item) => {
    expect(() => orderTotalCents([item])).toThrow(RangeError);
  });

  it("rejects totals beyond the safe integer range", () => {
    expect(() =>
      orderTotalCents([{ unitPriceCents: Number.MAX_SAFE_INTEGER, quantity: 2 }]),
    ).toThrow(RangeError);
  });
});

describe("formatCents", () => {
  it("formats whole and fractional parts", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(4096)).toBe("$40.96");
  });
});
