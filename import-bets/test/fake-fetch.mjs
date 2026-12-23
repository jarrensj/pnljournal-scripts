// Stands in for Kalshi, Polymarket and pnljournal in the tests, and reports
// every request on stderr. Refuses a key sent to the wrong service.
const replies = {
  "api.elections.kalshi.com/trade-api/v2/portfolio/fills": { fills: [{ fill_id: "f", ticker: "K1", outcome_side: "yes", count_fp: "10.00", yes_price_dollars: "0.4000", fee_cost: "0.1000", created_time: "2026-12-01T18:00:00Z" }], cursor: "" },
  "api.elections.kalshi.com/trade-api/v2/portfolio/settlements": { settlements: [{ ticker: "K1", market_result: "yes", yes_count_fp: "10.00", no_count_fp: "0.00", settled_time: "2026-12-01T22:00:00Z" }], cursor: "" },
  "api.elections.kalshi.com/trade-api/v2/markets": { markets: [{ ticker: "K1", event_ticker: "E1", title: "Who wins?", yes_sub_title: "Denver" }] },
  "api.elections.kalshi.com/trade-api/v2/events": { events: [{ event_ticker: "E1", title: "Atlanta vs Denver", category: "Sports", product_metadata: { competition: "Pro Basketball (M)" } }] },
  "api.polymarket.us/v1/portfolio/activities": {
    eof: true,
    activities: [
      { positionResolution: { marketSlug: "p", side: "POSITION_RESOLUTION_SIDE_SHORT", updateTime: "2026-12-01T23:00:00Z", beforePosition: { netPositionDecimal: "-5" } } },
      { trade: { id: "t", marketSlug: "p", state: "TRADE_STATE_CLEARED", createTime: "2026-12-01T19:00:00Z", qtyDecimal: "5", isAggressor: true, aggressorExecution: { order: { side: "ORDER_SIDE_SELL", marketMetadata: { title: "Bucks at Mavericks" } }, lastPx: { value: "0.6" } }, market: { marketSides: [{ description: "Mavericks", long: true, team: { league: "NBA" } }, { description: "Bucks", long: false }] } } },
    ],
  },
  "www.pnljournal.com/api/v1/me": { email: "test@example.com", time_zone: "UTC" },
  "www.pnljournal.com/api/v1/trades": { trades: [{ closed_at: "2026-12-01T22:00:00Z", pnl: 5.9, market: "Atlanta vs Denver", outcome: "Denver" }] },
};

globalThis.fetch = async (input, { method = "GET", headers = {}, body } = {}) => {
  const url = new URL(input);
  console.error(`REQUEST ${method} ${url.host}${url.pathname} ${body ?? ""}`);
  const sent = JSON.stringify(headers);
  const owner = { "kid-secret": "api.elections.kalshi.com", "pid-secret": "api.polymarket.us", pnl_secret: "www.pnljournal.com" };
  for (const [key, host] of Object.entries(owner)) {
    if (sent.includes(key) && url.host !== host) throw new Error(`${key} was sent to ${url.host}`);
  }
  const reply = replies[url.host + url.pathname];
  return Response.json(reply ?? {}, { status: reply ? (method === "POST" ? 201 : 200) : 404 });
};
