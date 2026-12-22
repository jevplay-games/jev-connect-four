# Reports

Play and Reports are two views of one page. Opening Reports hides the board and its keys; returning to Play shows the same game, move for move. `#reports` in the address opens Reports directly. Nothing in Reports starts a match, calls Jev or sends anything.

| Tab | Holds | Who can read it |
| --- | --- | --- |
| My record | Results, trend, Jev’s tactical slips, confidence bands, timing, errors, builds | The account or guest session that played |
| Community | Ranked results for the world, a server or a channel: totals, trend, profile and side, players, leaderboard | World: everyone. Server and channel: a signed-in player with a fresh verified grant, for that place only |
| Matches | Own matches with filters and paging | As My record |
| Jev decisions | One row per opponent turn in own ended matches, filtered by result, close calls, slips, confidence and more | As My record |
| Jev log | Every turn of one match, the current one included | As My record. Local practice stays in the browser |
| Charts & export | The earlier analytics page, unchanged: current match or recent matches, charts and exports | As My record |

Local practice is never counted in My record or Community.

## What one player can see of another

Only what the leaderboard already publishes: public player ID, display name, and win, draw, loss and forfeit counts of verified ranked matches, here also split by profile, side, build and period. Practice matches, match IDs, moves, turn times and Jev records are never included. A player with no ranked match in the chosen scope answers `404 PLAYER_NOT_IN_SCOPE`, the same as one who does not exist.

Jev's own play in a community is pooled, and is withheld until at least three players have ranked matches for the chosen filters. The threshold limits what a pool says about one person; it is not a formal privacy guarantee.

## Reading the figures

- Every rate shows its count. Under 20 observations it is marked as a small sample.
- This game does not compute exact best play. A **tactical slip** is an immediate fact: a win not taken, or a win allowed when a safe column existed. No slip does not mean the move was good.
- Jev's figures cover decisions with source `model` only. Turns with one safe column (`tactical`) and failed decisions are counted separately. No other opponent ever moves in Jev's place on the server.
- A build is one `opponentVersion`. Community results open on the current build and say how many ranked matches older builds hold. Mixed builds are labeled.
- Trends use UTC days for periods up to 30 days, and otherwise weeks starting on Monday.
- Jev's figures read the newest 200 matching ended matches. Filters are applied before that limit. Result counts have no such limit.

## The Jev log

For each turn: the position, legal columns in the order built, which were offered to Jev and why the others were held back, bounded search results, factor scores and confidence, question text and levels, the column Jev scored highest and the column played, every request with HTTP status, time and result, retries, tokens, model, policy and build, immediate tactics, the match result, and a list of what this record lacks.

Shown as missing: model reasoning (the model returns none), the body of a rejected answer (not stored), exact best play (not computed), and all decision evidence once a match passes the storage period (90 days by default). Moves and results remain, and tactics are then recomputed from the moves and say so.

## Jagged evidence

A player can flag an ended match's move only when Jev decided it. They choose a better legal column, say why, review the exact file and download it. If the safeguards kept that column from Jev, the file says `offeredToJev: false`, so Jev is not blamed for it. Flags live in the open page only and are gone after a reload. Editing the note requires a new review.

The file (`jevplay.jagged/1`, label `Jagged`) is built field by field in `public/jevlog.js`. The request is rebuilt from the board with `public/policy.js` and `public/questions.js` and compared with the stored one; if they differ, it is left out and listed under `missing`. The file holds no player, session, match, server or channel identifier, no display name, no time of day, no headers and no raw response. Known account details, addresses, handles, long numbers and token-like text are removed from the note. A name the page does not know can still slip through, so the page asks the player to read the file first.

`docs/samples/jagged-sample.json` is a sample made from a fixture match, with `"sample": true`. It is not a real Jev decision.
