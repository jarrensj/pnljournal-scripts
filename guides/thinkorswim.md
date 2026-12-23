# Use your agent with thinkorswim

Export your trades from thinkorswim to a file, and your agent can work out the closed ones and log them in [pnljournal](https://www.pnljournal.com). There's no script to run, and your agent never signs in to Schwab.

> [!NOTE]
> **Schwab is testing its own MCP server,** which would let an agent read your account directly. For now it's [a pilot for select clients who use Claude](https://pressroom.aboutschwab.com/news-details/2026/Schwab-Announces-Platform-Enhancements-Including-MCP-Server-to-Connect-Clients-AI-Platforms-With-Their-Schwab-Accounts/default.aspx). It can also place trades. If you aren't in it, use the file. Don't give your Schwab login to an agent or to an unofficial server.

## 1. Connect pnljournal

Follow [the steps in the main README](../README.md#log-trades-by-asking-your-agent).

## 2. Export your trades

In the thinkorswim desktop app:

1. Open **Monitor**, then **Account Statement**.
2. Pick the dates. It shows only the last 24 hours until you change it. Start early enough to include when you **opened** the trades, not only when you closed them.
3. Check that **Trade History** is listed with its time, side, quantity, symbol and price columns.
4. Open the menu in the top right corner, choose **Export to File**, and save it as a CSV outside this repo.

The file can include your account number and balances, and your AI provider sees what your agent reads. Delete those parts first if you don't want to share them, but keep Trade History and the cash section, which has your fees.

## 3. Ask your agent

Put your file's path in place of `FILE`:

```
Import my closed thinkorswim trades from this week into pnljournal. My account statement is at FILE.

Follow the rules at https://github.com/jarrensj/pnljournal-scripts/blob/main/guides/importing-trades.md. Use "thinkorswim" as the source. Ask me which time zone the file's times are in.

Show me the trades first. Log them only after I say yes.
```

## Good to know

- **Trade History lists buys and sells, not the profit on each trade.** Your agent works that out, so compare a few with thinkorswim.
- **Delete the file** when you're done with it.

This isn't made or endorsed by Schwab, and nothing here is financial advice.
