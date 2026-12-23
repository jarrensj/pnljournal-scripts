# Use your agent with Robinhood

Robinhood has its own MCP server, so your agent can read your closed Robinhood trades and log them in [pnljournal](https://www.pnljournal.com). There's no script to run.

> [!CAUTION]
> **Robinhood's server can also place trades.** The prompt below tells your agent to only read, but that's an instruction, not a lock. Do step 3 before you ask it for anything.

- **pnljournal never connects to Robinhood.** It only gets the trades your agent logs.
- **Your AI provider sees what your agent reads.** That can be all your Robinhood accounts, with their account numbers, balances and order history.

## 1. Connect pnljournal

Follow [the steps in the main README](../README.md#log-trades-by-asking-your-agent).

## 2. Connect Robinhood

You need a Robinhood individual investing account in good standing. Connecting an agent also opens a separate Robinhood MCP account.

In Claude Code, run this in your terminal. Then start Claude Code, enter `/mcp`, pick `robinhood-trading` and sign in:

```sh
claude mcp add --transport http --scope user robinhood-trading https://agent.robinhood.com/mcp/trading
```

In Codex:

```sh
codex mcp add robinhood-trading --url https://agent.robinhood.com/mcp/trading
```

For another agent, see [Robinhood's guide](https://robinhood.com/us/en/support/articles/onboarding-an-external-agent/).

Sign in only on Robinhood's own page. Never give your agent your password or a sign-in code.

## 3. Keep it from trading

- **Don't put money in the MCP account.** Your agent can only trade with money that's in it, and importing trades doesn't need any.
- **Turn on trade approvals.** They're [off by default](https://robinhood.com/us/en/support/articles/trading-with-your-agent/) for agents you connect yourself. In Robinhood, open your MCP account's tab, tap your connected agent, and turn on **Trade approvals** under Safety Controls. Then you have to place each order yourself.

## 4. Ask your agent

```
Import my closed Robinhood trades from this week into pnljournal.

Read my realized P&L trade history, and my filled orders for when each position was opened and closed. Follow the rules at https://github.com/jarrensj/pnljournal-scripts/blob/main/guides/importing-trades.md, and the prediction market rules at https://github.com/jarrensj/pnljournal-scripts/blob/main/guides/robinhood.md. Use "Robinhood" as the source. Only read from Robinhood: never place, change or cancel an order.

Show me the trades first. Log them only after I say yes.
```

## Prediction markets

Robinhood lists these trades without the market, the side or when you bought, so your agent has to ask you. Rules for agents:

1. Work out what the user paid: contracts × settlement price − realized gain. Divide that by the contracts for the average price.
2. Show the user the list, say that Robinhood doesn't share the rest, and ask which market and side each one was.
3. If you suggest a match, say what it's based on, like a game that ended when the contract settled, and how sure you are. Wait for the user to confirm it.
4. If they don't know, leave that one out and say so.
5. Log the rest with the league or category as `ticker`, like `NBA`, plus `market`, `outcome`, `price`, `cost` and the source. Leave out `opened_at` unless the user tells you.

## Good to know

- **You can also say "save what I hold on Robinhood".** It shows on your dashboard, with what each position is up or down.
- **Agents make mistakes.** Compare a few trades with the Robinhood app.
- **To disconnect,** remove the server from your agent.

This isn't made or endorsed by Robinhood, and nothing here is financial advice.
