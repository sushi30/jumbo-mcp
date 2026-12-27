/** Convert a decimal EUR amount to integer cents at the MCP boundary. */
export function eurosToCents(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== "string" && typeof value !== "number") throw new Error("Invalid EUR amount");
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error(`Invalid EUR amount: ${value}`);
  const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new Error("EUR amount exceeds safe integer range");
  return match[1] ? -cents : cents;
}

function convertFields<T extends object>(value: T, fields: string[]): T {
  const result: any = { ...value };
  for (const field of fields) if (field in result) result[field] = eurosToCents(result[field]);
  return result;
}

function receiptItem(item: any): any {
  return convertFields(item, ["price", "unit_price"]);
}

export function receiptMoney(details: any): any {
  return {
    ...convertFields(details, ["total", "amount_paid", "returned_deposit", "charged_deposit", "total_discount", "subtotal"]),
    items: details.items.map(receiptItem),
    vat_breakdown: details.vat_breakdown.map((vat: any) => convertFields(vat, ["amount_excl", "vat_amount", "amount_incl"])),
  };
}

export function receiptSearchMoney(result: any): any {
  return { ...result, matches: result.matches.map((match: any) => ({ ...match, matched_items: match.matched_items.map(receiptItem) })) };
}

export function statiegeldMoney(result: any): any {
  return { ...convertFields(result, ["total_returned", "total_charged", "net_returned"]), receipts: result.receipts.map((receipt: any) => convertFields(receipt, ["returned_deposit", "charged_deposit", "net_deposit", "amount_paid", "total"])) };
}

/** Jumbo's order money objects are decimal major-unit amounts. */
function orderMoney(value: any): any {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(orderMoney);
  if (typeof value !== "object") return value;
  if ("amount" in value && "currency" in value) {
    if (value.currency !== "EUR") throw new Error(`Unsupported order currency: ${value.currency}`);
    return { ...value, amount: eurosToCents(value.amount) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, orderMoney(child)]));
}
export function ordersMoney(result: any): any { return orderMoney(result); }
export function basketMoney(result: any): any { return convertFields(result, ["subtotal", "total_to_pay"]); }

/** Order deposit catalogue, returned deposits and their total. */
export function depositsMoney(result: any): any {
  return {
    ...result,
    deposits: result.deposits.map((deposit: any) => convertFields(deposit, ["unit_price"])),
    returned: {
      ...convertFields(result.returned, ["total"]),
      items: result.returned.items.map((item: any) => convertFields(item, ["unit_price"])),
    },
  };
}

/** Buying-stamp balance is the only monetary field on the stamps response. */
export function stampsMoney(result: any): any {
  return {
    ...result,
    buying_stamps:
      result.buying_stamps == null
        ? result.buying_stamps
        : convertFields(result.buying_stamps, ["monetary_value"]),
  };
}

/** Account offers carry decimal EUR discounts and minimum-spend thresholds. */
export function promoDigestMoney(result: any): any {
  return {
    ...result,
    account_offers: result.account_offers.map((offer: any) =>
      convertFields(offer, ["euros_discount", "minimum_spent"])
    ),
  };
}
