# Use your agent with Webull

Webull has its own MCP server, so your agent can read your Webull orders and log the closed trades in [pnljournal](https://www.pnljournal.com). There's no script to run.

- **pnljournal never connects to Webull.** It only gets the trades your agent logs.
- **Your AI provider sees what your agent reads,** including your Webull orders, positions and balances.

## 1. Connect pnljournal

Follow [the steps in the main README](../README.md#log-trades-by-asking-your-agent).

## 2. Connect Webull

In Claude Code, run this in your terminal. Then start Claude Code, enter `/mcp`, pick `webull` and sign in:

```sh
claude mcp add --transport http --scope user webull https://api.webull.com/mcp
```

In Codex:

```sh
codex mcp add webull --url https://api.webull.com/mcp
```

For another agent, see [Webull's guide](https://developer.webull.com/apis/docs/AI-friendly-Resources/mcp/).

When Webull asks what to allow:

- **Choose "Non-Trading".** Importing trades doesn't need more, and your agent can't create orders with it.
- **Pick only the accounts you want to journal.**

Sign in only on Webull's own page. Never give your agent your password or trading password.

## 3. Ask your agent

```
Import my closed Webull trades from this week into pnljournal.

Read my Webull order history, and follow the rules at https://github.com/jarrensj/pnljournal-scripts/blob/main/guides/importing-trades.md. Use "Webull" as the source. Only read from Webull: never create, change or cancel an order, and never post to its community.

Show me the trades first. Log them only after I say yes.
```

## If you can't connect it

Export your orders from the Webull desktop app instead: open your account's **Orders**, then its menu, then **Export Orders**. Webull [emails you a CSV file](https://www.webull.com/help/faq/992-How-do-I-get-a-copy-of-my-transaction-history). Save it outside this repo, and give your agent its path with the prompt above.

## Good to know

- **Webull's order history lists orders, not the profit on each trade.** Your agent works that out, so compare a few with the Webull app.
- **To disconnect,** remove the server from your agent. Then, in the Webull app, go to Account Management, AI Instruction Management, Manage Authorization.

This isn't made or endorsed by Webull, and nothing here is financial advice.
