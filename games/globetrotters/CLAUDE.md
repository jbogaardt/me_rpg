# Globetrotters

A single-page street-view guessing game (`index.html`, no build step) on the gallery. Each round drops the players on a random Google Street View panorama; they walk around (the panorama's arrows and click-to-go), then pin a guess on a small map. Points fall off with distance (`pointsFor`: 5000 at the spot, about a third at the region's `scale` km). Rounds never run out: the host presses **Next round** until someone chooses **End game**, which shows the final standings.

## Google Maps

The Maps JavaScript API (loaded with `importLibrary`) supplies the panorama, the guessing map and the results map. `MAPS_KEY` is committed on purpose: it is restricted in Google Cloud to `https://jbogaardt.github.io/me_rpg/*` and to the Maps JavaScript API, so it does nothing anywhere else (Google designs browser keys this way). Locally it is refused (`gm_authFailure` says so); `?key=` swaps in your own key. Places come from `BOXES` (mostly-land boxes with good coverage, weighted, tagged by region): `findPlace` asks `StreetViewService.getPanorama` for Google's own imagery near a random point and skips lone photos with no links (you could not walk). The address and road labels are hidden; **Start spot** returns to where the round began.

## Players

- **One device**: the start screen's names are the players on this device. More than one takes turns: a "pass the device" card hides the street between turns.
- **Online**: `net.js` is a plain-script port of Me RPG's connection layer (like `games/catsvsbirds/net.js`) using all three relay seats, so up to three friends join the host (who can also have several local players). The host owns every rule (same as Me RPG): it picks the place, collects guesses, scores and sends results. Messages: guest → host `hello {name}`, `guess {n, lat, lng}`, `skip {n}`; host → guest `welcome {id}`, `roster`, `round {n, pano, heading, region, secs}` (the pano id only, no answer), `reveal {n, lat, lng, results}`, `end`. A friend who joins mid-round gets the current round; one who leaves stops being waited for, and rejoining under the same name keeps their score.
- **Timer** (optional, per round): when it runs out, a placed-but-unsent pin counts, everyone else scores 0.

Setup (names, region, timer) is kept in `localStorage` under `globetrotters:setup`. `e2e/globetrotters.spec.ts` runs the flow against a stub of the Maps API.
