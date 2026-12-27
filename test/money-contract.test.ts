import { test } from "node:test";
import assert from "node:assert/strict";
import { eurosToCents, stampsMoney } from "../src/money.js";
import { createServer } from "../src/index.js";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

test("decimal amounts convert exactly, including negatives and nulls", () => {
  for (const [input, expected] of [["114.75", 11475], ["0.29", 29], [-1.23, -123], ["3", 300], [null, null]] as const) assert.equal(eurosToCents(input), expected);
  assert.throws(() => eurosToCents("1.234"));
  assert.throws(() => eurosToCents("bad"));
  assert.equal(stampsMoney({ buying_stamps: null }).buying_stamps, null);
});

test("MCP money values use cents across receipts, orders, basket, deposits, stamps and offers", async () => {
  const item = { name: "Milk", price: 2.19, unit_price: 1.09, quantity: 2 };
  const stub = {
    getReceiptDetails: async () => ({ total: 13.84, amount_paid: 13.84, total_discount: -0.29, subtotal: null, items: [item], vat_breakdown: [{ rate_percent: 9, amount_excl: 1.0, vat_amount: 0.09, amount_incl: 1.09 }], raw_lines: ["1,09"] }),
    searchReceipts: async () => ({ matches: [{ matched_items: [item] }] }),
    getBasket: async () => ({ lines: [{ unit_price: 635, quantity: 2 }], subtotal: "12.70", total_to_pay: "12.70", currency: "EUR" }),
    listOrders: async () => ({ orders: [{ items: [{ quantity: 2, pricePerUnit: { price: { amount: "3.99", currency: "EUR" }, unit: "piece" } }], total_to_pay: { amount: "114.75", currency: "EUR" } }] }),
    getStatiegeldSummary: async () => ({ total_returned: 1.5, total_charged: 0.25, net_returned: 1.25, receipts: [{ returned_deposit: 1.5, net_deposit: 1.25, total: 13.84 }] }),
    getDeposits: async () => ({
      order_id: "6287460692",
      deposits: [{ sku: "141152STK", unit_price: "5.00", currency: "EUR" }],
      returned: { items: [{ sku: "850225STK", unit_price: "0.75", currency: "EUR", returned_quantity: 5 }], total: "5.75", currency: "EUR" },
    }),
    getStamps: async () => ({
      digital_stamps: [],
      saving_campaigns: [],
      buying_stamps: { monetary_value: 73.9, amount_of_stamps: 711, amount_of_stamps_per_card: 25 },
    }),
    getPromoDigest: async () => ({
      matched: [{ was_price: 199, now_price: null, unit_price: 50 }],
      account_offers: [
        { id: "1", euros_discount: null, percentage_discount: 25, minimum_spent: 0.1 },
        { id: "2", euros_discount: 2.5, percentage_discount: null, minimum_spent: 40 },
      ],
    }),
  };
  const server = createServer(stub as any);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "money-test", version: "1" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  const call = async (name: string, args: any = {}) => {
    const result: any = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, result.content[0]?.text);
    return JSON.parse(result.content[0].text);
  };
  try {
    const receipt = await call("jumbo_get_receipt_details", { transaction_id: "r" });
    assert.equal(receipt.total, 1384); assert.equal(receipt.total_discount, -29); assert.equal(receipt.subtotal, null);
    assert.equal(receipt.items[0].price, 219); assert.equal(receipt.items[0].quantity, 2);
    assert.equal(receipt.vat_breakdown[0].vat_amount, 9); assert.equal(receipt.vat_breakdown[0].rate_percent, 9); assert.deepEqual(receipt.raw_lines, ["1,09"]);
    assert.equal((await call("jumbo_search_receipts", { query: "Milk" })).matches[0].matched_items[0].unit_price, 109);
    const basket = await call("jumbo_get_basket"); assert.equal(basket.subtotal, 1270); assert.equal(basket.lines[0].unit_price, 635);
    const order = (await call("jumbo_list_orders")).orders[0]; assert.deepEqual(order.total_to_pay, { amount: 11475, currency: "EUR" }); assert.equal(order.items[0].pricePerUnit.price.amount, 399); assert.equal(order.items[0].quantity, 2);
    const summary = await call("jumbo_get_statiegeld_summary"); assert.equal(summary.net_returned, 125); assert.equal(summary.receipts[0].total, 1384);
    const deposits = await call("jumbo_get_deposits", { order_id: "6287460692" });
    assert.equal(deposits.deposits[0].unit_price, 500);
    assert.equal(deposits.returned.items[0].unit_price, 75);
    assert.equal(deposits.returned.total, 575);
    const stamps = await call("jumbo_get_stamps");
    assert.equal(stamps.buying_stamps.monetary_value, 7390);
    assert.equal(stamps.buying_stamps.amount_of_stamps, 711);
    assert.equal(stamps.buying_stamps.amount_of_stamps_per_card, 25);
    const digest = await call("jumbo_get_promo_digest");
    assert.equal(digest.matched[0].was_price, 199);
    assert.equal(digest.account_offers[0].minimum_spent, 10);
    assert.equal(digest.account_offers[0].percentage_discount, 25);
    assert.equal(digest.account_offers[1].euros_discount, 250);
    assert.equal(digest.account_offers[1].minimum_spent, 4000);
  } finally { await client.close(); await server.close(); }
});
