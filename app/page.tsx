import { formatCents, orderTotalCents } from "@/domain/order-total";

const sampleOrder = [
  { unitPriceCents: 1250, quantity: 2 },
  { unitPriceCents: 399, quantity: 1 },
];

export default function Home() {
  return (
    <main>
      <h1>harness-template</h1>
      <p>Sample order total: {formatCents(orderTotalCents(sampleOrder))}</p>
      <p>
        Health check: <a href="/api/health">/api/health</a>
      </p>
    </main>
  );
}
