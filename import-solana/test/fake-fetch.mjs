// Stands in for Helius and pnljournal in the tests, and reports every request
// on stderr. Refuses a key sent to the wrong service. All made up.
const ME = `Me${"1".repeat(40)}`;
const POOL = `Poo${"1".repeat(39)}`;
const MINT = `Mint${"1".repeat(39)}`;
const WSOL = "So11111111111111111111111111111111111111112";

const history = [
  {
    signature: "buy1111111111", parserStatus: "OK",
    parsed: {
      blockTime: Date.parse("2026-12-01T18:00:00Z") / 1000, fee: 5000, feePayer: ME, transactionStatus: "OK",
      nativeTransfers: [{ fromUserAccount: ME, toUserAccount: POOL, amount: 1_500_000_000 }],
      tokenTransfers: [{ fromUserAccount: POOL, toUserAccount: ME, mint: MINT, rawTokenAmount: 1000, decimals: 6 }],
    },
  },
  {
    signature: "sell111111111", parserStatus: "OK",
    parsed: {
      blockTime: Date.parse("2026-12-01T20:00:00Z") / 1000, fee: 5000, feePayer: ME, transactionStatus: "OK",
      nativeTransfers: [],
      tokenTransfers: [
        { fromUserAccount: ME, toUserAccount: POOL, mint: MINT, rawTokenAmount: 1000, decimals: 6 },
        { fromUserAccount: POOL, toUserAccount: ME, mint: WSOL, rawTokenAmount: 2_000_000_000, decimals: 9 },
      ],
    },
  },
];

function heliusReply(url, body) {
  if (url.pathname === "/v1/parsed-events/transaction-history") {
    return body.address === ME ? { data: history } : { data: [] };
  }
  if (body.method === "getAssetBatch") {
    return { jsonrpc: "2.0", id: "1", result: body.params.ids.map((id) => ({ id, content: { metadata: { symbol: "TEST" } } })) };
  }
  return { jsonrpc: "2.0", id: "1", error: { message: "unknown method" } };
}

globalThis.fetch = async (input, { method = "GET", headers = {}, body } = {}) => {
  const url = new URL(input);
  const request = JSON.parse(body ?? "null");
  console.error(`REQUEST ${method} ${url.host} ${request?.method ?? url.pathname}`);
  const sent = JSON.stringify(headers) + url.href + (body ?? "");
  if (sent.includes("hel_secret") && url.host !== "mainnet.helius-rpc.com") throw new Error(`hel_secret was sent to ${url.host}`);
  if (sent.includes("pnl_secret") && url.host !== "www.pnljournal.com") throw new Error(`pnl_secret was sent to ${url.host}`);

  if (url.host === "mainnet.helius-rpc.com") return Response.json(heliusReply(url, request));
  if (url.pathname === "/api/v1/me") return Response.json({ email: "test@example.com", time_zone: "UTC" });
  if (url.pathname === "/api/v1/trades") return Response.json(method === "POST" ? { trade: {} } : { trades: [] }, { status: method === "POST" ? 201 : 200 });
  return Response.json({}, { status: 404 });
};
