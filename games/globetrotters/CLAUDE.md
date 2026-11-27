# Globetrotters

A single-page street-view guessing game (`index.html`, no build step) on the gallery. Each round drops the players on a random Google Street View panorama; they walk around (the panorama's arrows and click-to-go), then pin a guess on a small map. Points fall off with distance (`pointsFor`: 5000 at the spot, about a third at the region's `scale` km). Rounds never run out: the host presses **Next round** until someone chooses **End game**, which shows the final standings.

## Google Maps

The Maps JavaScript API (loaded with `importLibrary`) supplies the panorama, the guessing map and the results map. `MAPS_KEY` is committed on purpose: it is restricted in Google Cloud to `https://jbogaardt.github.io/me_rpg/*` and to the Maps JavaScript API, so it does nothing anywhere else (Google designs browser keys this way). Locally it is refused (`gm_authFailure` says so); `?key=` swaps in your own key. Places come from `BOXES` (mostly-land boxes with good coverage, weighted, tagged by region): `findPlace` asks `StreetViewService.getPanorama` for Google's own imagery near a random point and skips lone photos with no links (you could not walk). The address and road labels are hidden; **Start spot** returns to where the round began. The compass (top right) is the page's own: Google's pan control is off, and `pov_changed` turns the dial.

## Players

- **One device**: the start screen's names are the players on this device. More than one takes turns: a "pass the device" card hides the street between turns.
- **Online**: `net.js` is a plain-script port of Me RPG's connection layer (like `games/catsvsbirds/net.js`) using all three relay seats, so up to three friends join the host (who can also have several local players). The host owns every rule (same as Me RPG): it picks the place, collects guesses, scores and sends results. Messages: guest → host `hello {name}`, `guess {n, lat, lng}`, `skip {n}`; host → guest `welcome {id}`, `roster`, `round {n, pano, heading, region, secs, rush}` (the pano id only, no answer), `rush {n, secs, by}`, `reveal {n, lat, lng, results}`, `end`. A friend who joins mid-round gets the current round; one who leaves stops being waited for, and rejoining under the same name keeps their score.
- **Lobby**: hosting opens a lobby (code, join link, who is in); nothing starts until the host presses **Start game**.
- **The clock** is per device (`startClock`, `S.deadline`): it starts when that player starts looking (after the pass-the-device card, after their round loads), from the round's `secs` (0 = no timer). Running out sends a placed pin, or sits the player out (0 points). The host reveals once everyone is in; there is no shared deadline.
- **Hurry-up** (online only, setting `rush`): the round's first pin puts everyone still looking on a short clock (`rush` message; a friend joining late gets the time left, and the host's later local turns are capped too), with or without a timer.

Setup (names, region, timer, hurry-up) is kept in `localStorage` under `globetrotters:setup`. `e2e/globetrotters.spec.ts` runs the flow against a stub of the Maps API.
