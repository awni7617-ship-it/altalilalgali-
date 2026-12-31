# No Bars

A world map for your phone that keeps working with no signal: map, search, driving and walking directions with voice, nearby help, and a "Stranded" screen. It is a website you add to your Home Screen.

## What is on the phone

- **The whole world, automatically (39 MB).** Every country, border, highway and river, plus 333,000 searchable cities, towns, districts and airports, with spelling mistakes and other alphabets understood.
- **Help anywhere, also with no signal.** 138,000 hospitals, 69,000 police and 72,000 fire stations, 495,000 fuel stations, 422,000 pharmacies, 357,000 drinking water points and 467,000 public toilets, in that same download.
- **Street-level detail for the areas you save.** Roads, buildings, shops, services and (where published) house numbers. Type a place, check it on the map with its country and size, then confirm. Central Riyadh, 20 x 20 km, is about 50 MB to download and 16 MB kept.
- **You, in 3D.** A car while you drive and a walking figure while you are on foot, both yours to choose (My maps, then "Your car and your look"). The camera follows behind you, a meter shows your speed, and Preview plays a trip before you make it.
- **Your own places.** Tap Save, then where you are, a spot on the map or a search result, and give it any name, also when the map does not know the place. Your names come first in search.
- **Search that starts where you are.** "hospital", "nearest mcdonalds" or "shell petrol station" list what is closest to you, wherever the map happens to be. A big town typed in full still comes first, and "hotels near heathrow" or "hospitals in london" look there. With a connection the search also looks at the live map around you, for at most 6 MB at a time (My maps has a switch for it).

Street maps of the entire planet are about 585 GB, so they cannot all fit on a phone.

## Where the maps come from

[Overture Maps](https://overturemaps.org), built from OpenStreetMap and others, with a new release about once a month. The app reads the newest release directly from Overture's public storage, trims it on the phone, and tells you when a newer one is out. With a connection you can also look at streets anywhere without saving them. Traffic, closures and opening hours need a connection and are not included.

## Put it on Cloudflare

1. In the Cloudflare dashboard open **Workers & Pages**, then **Create**, then **Import a repository**, and choose this repository.
2. Keep the name `nobars`, leave the build command empty, keep the deploy command `npx wrangler deploy`, and deploy.

Every later push to the connected branch publishes again. From a computer: `npm install`, `npx wrangler login`, `npm run deploy`.

## Working on it

- `npm run dev` builds and serves on http://localhost:8787
- `npm test` drives the real app in a browser, including with the server stopped and the network off. One part on its own: `node test/trip.mjs`, `node test/places.mjs` and so on. `SITE=https://… node test/trip.mjs` tries the published site
- `npm run test:webkit` does the same in Safari's engine on Linux (`apt-get install webkit2gtk-driver xvfb`)
- `tools/build-world.mjs` rebuilds the world map; `tools/world-places.py` then `tools/build-places.mjs` rebuild the place list; `tools/world-help.py` then `tools/build-help.mjs` the list of hospitals and other help
- `tools/make-icons.mjs` draws the icons; `tools/make-models.mjs` sculpts the cars and the person in `public/models.bin`

| File | Job |
| --- | --- |
| `src/live.js` | Finds which bytes of the live release cover an area |
| `src/trim.js` | Shrinks raw tiles; builds the road network and search text |
| `src/route.js`, `src/guide.js` | Directions and turn-by-turn guidance |
| `src/you.js`, `src/motion.js` | You on the map: smooth movement between GPS positions, and the camera |
| `src/figure.js`, `src/looks.js`, `src/walk.js` | Drawing the car and the walking person |
| `src/meter.js`, `src/preview.js`, `src/portrait.js` | Speed meter, trip preview, and the picture of your car or you |
| `src/worker-tiles.js` | Feeds the map from the phone, or live when online |
| `src/areas.js`, `src/worker-save.js` | Saving, pausing, updating and deleting areas |
| `src/worker-query.js` | Search and nearby places |
| `src/kinds.js` | What a word like "hospital" means in many languages, and which places really are one |
| `src/help.js` | Reads the worldwide list of help |
| `src/sw.js` | Keeps the app itself on the phone. An update is stored only when every file matches its fingerprint |

Map data © OpenStreetMap contributors (ODbL), Overture Maps Foundation, Natural Earth and others.
