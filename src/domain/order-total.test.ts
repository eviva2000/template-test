import { describe, expect, it } from "vitest";
import { applyPercentOffCents, formatCents, orderTotalCents } from "./order-total";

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

describe("applyPercentOffCents", () => {
  it("leaves the total unchanged at 0% off", () => {
    expect(applyPercentOffCents(4096, 0)).toBe(4096);
  });

  it("brings the total to exactly zero at 100% off", () => {
    expect(applyPercentOffCents(4096, 100)).toBe(0);
    expect(applyPercentOffCents(1, 100)).toBe(0);
  });

  it("rounds the discount to the nearest cent", () => {
    // 15% of 999 is 149.85 cents, so the discount is 150.
    expect(applyPercentOffCents(999, 15)).toBe(849);
    // 15% of 1001 is 150.15 cents, so the discount is 150.
    expect(applyPercentOffCents(1001, 15)).toBe(851);
  });

  it("rounds a half-cent discount up, in the customer's favour", () => {
    // 25% of 10 is 2.5 cents.
    expect(applyPercentOffCents(10, 25)).toBe(7);
  });

  it("stays exact for totals near the safe integer limit", () => {
    // 50% of an odd total is a half cent, which rounds the discount up.
    const total = Number.MAX_SAFE_INTEGER;
    expect(applyPercentOffCents(total, 50)).toBe((total - 1) / 2);
  });

  it.each([[-1], [101], [12.5], [Number.NaN]])("rejects percentOff %s", (percentOff) => {
    expect(() => applyPercentOffCents(1000, percentOff)).toThrow(RangeError);
  });

  it("rejects an invalid total", () => {
    expect(() => applyPercentOffCents(-1, 10)).toThrow(RangeError);
    expect(() => applyPercentOffCents(1.5, 10)).toThrow(RangeError);
  });
});

describe("orderTotalCents with a discount code", () => {
  const items = [
    { unitPriceCents: 1250, quantity: 2 },
    { unitPriceCents: 399, quantity: 4 },
  ];

  it("applies the code's percentage to the order total", () => {
    // 10% of 4096 is 409.6 cents, so the discount is 410.
    expect(orderTotalCents(items, { code: "SAVE10", percentOff: 10 })).toBe(3686);
  });

  it("is unchanged without a code", () => {
    expect(orderTotalCents(items)).toBe(4096);
  });
});

describe("formatCents", () => {
  it("formats whole and fractional parts", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(4096)).toBe("$40.96");
  });
});
