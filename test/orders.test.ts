import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JUMBO_TOKEN = "test-token";
process.env.JUMBO_TOKENS_FILE = "/nonexistent/jumbo-mcp/tokens.json";
delete process.env.JUMBO_REFRESH_TOKEN;
const { JumboClient } = await import("../src/client.js");
const { createServer } = await import("../src/index.js");
const { Client } = await import("@modelcontextprotocol/client");
const { InMemoryTransport } = await import("@modelcontextprotocol/server");

let calls: any[] = [];
function mock(orders: any[], details: Record<string, any> = {}) {
  calls = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ body, client: init.headers["apollographql-client-name"] });
    const data = body.query.includes("query OrdersPageOrders")
      ? { orders: { totalCount: orders.length, orders } }
      : { order: details[body.variables.orderId] ?? null };
    return { ok: true, status: 200, json: async () => ({ data }) } as Response;
  }) as typeof fetch;
}

test("empty orders return an empty page without detail requests", async () => {
  mock([]);
  assert.deepEqual(await new JumboClient().listOrders(), { offset: 0, limit: 10, total_count: 0, orders: [] });
  assert.deepEqual(calls[0].body.variables.input, { offset: 0, limit: 10, direction: "DESC", sortBy: "deliveryDate" });
  assert.equal(calls.length, 1);
});

test("upcoming and historical orders expose windows, status, item quantities and totals live", async () => {
  const money = { amount: 420, currency: "EUR" };
  mock([
    { orderId: 123, deliveryDate: "2030-01-02", slotStartTime: "10:00", slotEndTime: "12:00", status: "OPEN" },
    { orderId: 456, deliveryDate: "2024-01-02", status: "COMPLETED", totalToPayMoneyType: money },
  ], {
    123: { orderId: 123, progress: { status: "OPEN" }, items: [{ sku: "A", quantity: 2, orderedQuantity: 2, details: { title: "Milk" }, linePriceIncDiscount: money }], totals: { totalToPay: money } },
    456: { orderId: 456, items: [], totals: null },
  });
  const client = new JumboClient();
  const result = await client.listOrders(2, 5);
  assert.equal(result.orders[0].slot_start, "10:00");
  assert.equal(result.orders[0].slot_end, "12:00");
  assert.equal(result.orders[0].status, "OPEN");
  assert.equal(result.orders[0].items[0].details.title, "Milk");
  assert.deepEqual(result.orders[0].total_to_pay, money);
  assert.equal(result.orders[1].status, "COMPLETED");
  assert.deepEqual(result.orders[1].total_to_pay, money);
  assert.equal(calls.every(c => c.client === "JUMBO_WEB-orders"), true);
  await client.listOrders(2, 5);
  assert.equal(calls.length, 6);
});

test("missing detail is an error rather than an empty order", async () => {
  mock([{ orderId: 123 }]);
  await assert.rejects(new JumboClient().listOrders(), /details not found/);
});

test("MCP exposes the read-only tool and validates pagination", async () => {
  mock([]);
  const server = createServer();
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "orders-test", version: "1" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  try {
    const tool = (await client.listTools()).tools.find((t: any) => t.name === "jumbo_list_orders");
    assert.equal(tool?.annotations?.readOnlyHint, true);
    const result: any = await client.callTool({ name: "jumbo_list_orders", arguments: {} });
    assert.deepEqual(JSON.parse(result.content[0].text).orders, []);
    const invalid: any = await client.callTool({ name: "jumbo_list_orders", arguments: { limit: 31 } });
    assert.equal(invalid.isError, true);
  } finally { await client.close(); await server.close(); }
});
