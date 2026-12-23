// Stands in for Alchemy and pnljournal in the tests, and reports every request
// on stderr. Refuses a key sent to the wrong service. All made up.
const WALLET = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";
const ROUTER = "0x3333333333333333333333333333333333333333";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

const transfers = [
  { uniqueId: "a1", hash: "0xaa", category: "external", from: WALLET, to: ROUTER, asset: "ETH", rawContract: { value: "0x6f05b59d3b20000", address: null, decimal: "0x12" }, metadata: { blockTimestamp: "2026-12-01T18:00:00.000Z" } },
  { uniqueId: "a2", hash: "0xaa", category: "erc20", from: ROUTER, to: WALLET, asset: "TEST", rawContract: { value: "0x3635c9adc5dea00000", address: TOKEN, decimal: "0x12" }, metadata: { blockTimestamp: "2026-12-01T18:00:00.000Z" } },
  { uniqueId: "b1", hash: "0xbb", category: "erc20", from: WALLET, to: ROUTER, asset: "TEST", rawContract: { value: "0x3635c9adc5dea00000", address: TOKEN, decimal: "0x12" }, metadata: { blockTimestamp: "2026-12-01T20:00:00.000Z" } },
  { uniqueId: "b2", hash: "0xbb", category: "erc20", from: ROUTER, to: WALLET, asset: "USDC", rawContract: { value: "0x77359400", address: USDC, decimal: "0x6" }, metadata: { blockTimestamp: "2026-12-01T20:00:00.000Z" } },
];

function alchemyReply(body) {
  if (body.symbol) {
    return { symbol: "ETH", currency: "usd", data: [17, 18, 19, 20, 21].map((h) => ({ value: "3000", timestamp: `2026-12-01T${h}:00:00Z` })) };
  }
  const [params] = body.params;
  if (body.method === "alchemy_getAssetTransfers") {
    const mine = params.fromAddress ? (t) => t.from === params.fromAddress : (t) => t.to === params.toAddress;
    return { jsonrpc: "2.0", id: 1, result: { transfers: transfers.filter(mine) } };
  }
  if (body.method === "eth_getTransactionReceipt") {
    return { jsonrpc: "2.0", id: 1, result: { from: WALLET, gasUsed: "0x186a0", effectiveGasPrice: "0x2540be400" } };
  }
  return { jsonrpc: "2.0", id: 1, error: { message: "unknown method" } };
}

globalThis.fetch = async (input, { method = "GET", headers = {}, body } = {}) => {
  const url = new URL(input);
  const request = JSON.parse(body ?? "null");
  console.error(`REQUEST ${method} ${url.host} ${request?.method ?? url.pathname}`);
  const sent = JSON.stringify(headers) + url.href + (body ?? "");
  if (sent.includes("alc_secret") && !url.host.endsWith(".alchemy.com")) throw new Error(`alc_secret was sent to ${url.host}`);
  if (sent.includes("pnl_secret") && url.host !== "www.pnljournal.com") throw new Error(`pnl_secret was sent to ${url.host}`);

  if (url.host.endsWith(".alchemy.com")) return Response.json(alchemyReply(request));
  if (url.pathname === "/api/v1/me") return Response.json({ email: "test@example.com", time_zone: "UTC" });
  if (url.pathname === "/api/v1/trades") return Response.json(method === "POST" ? { trade: {} } : { trades: [] }, { status: method === "POST" ? 201 : 200 });
  return Response.json({}, { status: 404 });
};
