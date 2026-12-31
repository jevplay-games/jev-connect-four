# Google Analytics

The live site counts visits and games with Google Analytics 4, loaded through Google Tag Manager. This is separate from the match analytics in [ANALYTICS.md](ANALYTICS.md), which stay in this application.

| | |
|---|---|
| Container | `GTM-PK3C7KPB`, shared by jevplay.games and its games. The only place it is set here is `CONTAINER_ID` in `public/site-tags.js` |
| GA4 stream | `G-19T2RGVVGZ`, set in the container |
| Runs on | `connect-four.jevplay.games` only. Localhost, other hostnames and the Discord Activity (`frame_id` in the address) load nothing. Change the hostname in `site-tags.js` when the site moves |
| Host policy | `server/worker.js` adds the Google hosts to the Content-Security-Policy of pages, except pages opened with `frame_id` and API answers |

## Privacy

- Consent defaults are set before the container loads. Advertising signals are denied everywhere. `analytics_storage` is denied in the 27 EU states, Iceland, Liechtenstein, Norway, the UK and Switzerland, and granted elsewhere. There is no consent banner.
- The page address is reported as origin, path and `utm_*` parameters. Launch links carry a one-time ticket in the fragment, so nothing else is kept. The referrer is reduced to its origin, or to origin and path when it is this site.
- Never send names, Discord or community IDs, match or session IDs, moves, prompts or tokens. Push events only through `public/track.js`.
- There is no `<noscript>` frame: the game needs JavaScript, and the frame would skip the hostname, Discord and address rules.

## Events

Every push sets every parameter key, `undefined` where unused, because data layer values persist between pushes. `game_name` is always `connect-four`.

| Event | When | Parameters |
|---|---|---|
| `page_view` | Page load, sent once by the Google tag | |
| `game_start` | The player's first move is confirmed. Opening the page starts a match by itself, so that is not counted | `game_name`, `opponent`, `difficulty`, `ranked` |
| `game_finish` | The match ends after the player has moved | the same and `result` |
| `login` | Discord sign-in completed after the player pressed Connect Discord in this tab | `game_name`, `method` = `Discord` |
| `select_content` | The player opens Reports, another report tab or a match log | `game_name`, `content_type` = `report`, `content_id` = `record`, `community`, `matches`, `decisions`, `log` or `analysis` |
| `export_data` | A file is handed to the browser | `game_name`, `export_format` = `json`, `ndjson` or `csv` |

`opponent` is `jev` or `local`. `difficulty` is `easy`, `normal`, `hard` or `jev`. `ranked` is a boolean. `result` is `win`, `loss`, `draw`, `resigned` or `expired`, from the player's side.

A match is only a baseline when a page first sees it, so a reload repeats neither event. A match resumed after a reload reports its finish only. Not counted: a match left or resigned before the first move, an interrupted match, and a match that ended while no page was watching. The same match open in two tabs can report from each. Local practice that continues an interrupted match reports its finish only.

`tests/site-tags.test.js` covers the loader, the policy and the events without contacting Google.

## Live deployment and rollback

The live Worker is `jev-connect-four`, on the custom domain `connect-four.jevplay.games`. The committed `wrangler.jsonc` describes the planned rename: its Worker `jev-choice-four` and domain `choice-four.jevplay.games` do not exist yet, so do not deploy it unchanged. Use an uncommitted config with the live name, domain, variables and bindings.

The version before Google Analytics is `d97ef66f-0755-40cb-818b-85155318ee4f` (built from `e048599`). To go back:

```sh
npx wrangler rollback d97ef66f-0755-40cb-818b-85155318ee4f --name jev-connect-four
```

To stop only the analytics, remove the `site-tags.js` line from `public/index.html` and deploy.
