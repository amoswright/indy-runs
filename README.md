# Indy Runs (PWA)

Live: https://indy-runs-bath.web.app

Indy Pass ski areas within a chosen driving range of your home. On first launch you set a home (place search via OpenStreetMap Nominatim, or GPS) and a range in hours or miles; change both later under Info > Home & range.

Static site, no build step. Host the folder anywhere over HTTPS (GitHub Pages, Firebase Hosting, Netlify) and "Add to Home Screen".
Local test: `python3 -m http.server 8000` then open http://localhost:8000 (service worker works on localhost).

## Files
- index.html, styles.css, app.js: the app (vanilla JS, hash routes: #/ (map, the default), #/list, #/setup, #/r/<id>, #/plan, #/about; old #/map links still open the map)
- resorts.js: the dataset (185 North American alpine areas on the 2026-27 Indy Pass, plus 3 no longer listed). Edit freely.
- sw.js, manifest.webmanifest, icons/: PWA shell + offline caching of the app itself
- vendor/: MapLibre GL JS 4.7.1 (BSD-3) vendored so the shell works offline

## Live services (need a connection; none were reachable from where I built this, so they were tested only against mocked responses)
- Place search: nominatim.openstreetmap.org (search on submit only, per its usage policy).
- Routing: OSRM-compatible server, default https://router.project-osrm.org (public demo: rate-limited, no uptime promise, fine for personal use).
  Change it on the Info page to your own server. Routes exclude traffic, weather and border waits.
- Map tiles: tile.openstreetmap.org raster (light personal use). Swap the style in makeMap() if you outgrow it.
- Snow: api.open-meteo.com forecast API (free, no key, non-commercial use; attribution "Weather data by Open-Meteo.com", CC BY 4.0).
  One request per 50 resorts at each `summit` elevation: hourly snowfall for the past 120 h (24h/72h/120h totals), the model's natural snow depth,
  and daily snowfall for 7 days. Cached in localStorage for 3 hours. Model estimates, not resort reports; depth excludes man-made snow.
- Photos: Wikipedia search + page image at runtime, cached 30 days. Auto-matching can pick the wrong page ("wrong photo?" button).
  Many small hills have no Wikipedia image and get a generated profile instead.

## Data caveats
- All stats, coordinates, night/park flags and blackout/reservation notes come from each resort's Indy Pass page (indyskipass.com/our-resorts/<slug>), fetched 2026-11-06 (Le Relais, Mont Blanc, Mont Gleason, Mount Cain, Granite Gorge, Belleayre, Gore and Whiteface: 2026-12-27). `full: false` (13 resorts) means the page lacks acres or average snowfall.
- Covers every lift-served Indy partner in the US and Canada, including the Allied partners (Mont Ripley, Belleayre, Gore, Whiteface: discounts, not free days), North Cascade Heli (a discount partner, no lifts) and Eagle Point (closed for 2026-27 after fire and flood damage). Cross-country-only centers and international partners are listed below but are not in the app.
- Cape Smokey (NS) was added by hand and is flagged: it was an Indy partner through 2025-26, but its Indy page has been hidden since about April 2026 and it is not on the 2026-27 list. It has `listed: false`, which shows a "Not on current Indy list" tag.
- Before routing, drive times are estimated from straight-line distance (15 min + 1.6 min/mi; road miles = 1.3x). Routed times are fetched automatically when a home is set, for resorts within about 900 miles, in batches of 90 (the public OSRM demo caps table requests at 100 coordinates).
- Hoedown Hill (CO) and Snowstar (IL) were on the roster in November 2026 but gone by 2026-12-27, so they also have `listed: false`. Stoke Mountain (WA) is a partner but is an indoor training center, so it is left out.
- lat/lon are approximate.
- `summit`/`base` (ft) come from the Indy pages. A few were in metres or didn't match the listed vertical; those were converted, or base was set to summit minus vertical. 15 resorts have no elevation and use the model's own terrain height for snow.
- A few Indy-listed snowfall figures look wrong (for example Mont Rigaud 4 in, Sunburst 11 in); those carry a `flag`.
- `take` is an editorial read of the numbers, not a first-hand review. It does not assume any home location. Takes for the original 42 Northeast resorts were hand-written; the rest are generated from the stats.
- Indy rules (blackouts, reservations, Allied status) change; confirm on each resort's Indy page.

## Deploy to Firebase Hosting
```
npm i -g firebase-tools
firebase login
cd indy-runs-pwa
firebase init hosting   # pick your project; keep public dir as ".", say NO to SPA rewrite and NO to overwriting index.html
firebase deploy --only hosting
```
firebase.json is already included (no-cache on sw.js so updates roll out; bump CACHE in sw.js when you change files).

## Not in the app
### International partners (64, not in the app)
- Austria (12): Hochzeiger Bergbahnen Pitztal AG, Innsbruck Region, Kaunertal Glacier, OBERSTDORF KLEINWALSERTAL BERGBAHNEN, Obertauern, Petzen, Pitztal Glacier, Rauriser-Hochalmbahnen, SkiWelt, Skigebiet Heiligenblut-Großglockner, St Johann in Tirol, Steinplatte
- Chile (1): Corralco Resort de Montaña
- Czechia (1): Malá Úpa
- Finland (3): Levi, Pyhä Ski Resort, Ruka Ski Resort
- France (3): Domaine skiable des Contamines, Les 7 Laux, Orcières Merlette 1850
- France/Switzerland (1): Portes du Soleil
- Italy (1): Pila
- Japan (28): Amihari Onsen Ski Resort, Aomori Spring Ski Resort, Canmore Ski Village, Cupid Valley, Dynaland, Geto Kogen, Hirugano Kogen Ski Resort, Hodaigi Mountain Resort, Kamui Ski Links, Kandatsu Snow Resort, Maiko Resort, Mount Racey Ski Resort, Muica Snow Resort, Nayoro Piyashiri Ski Resort, Ninox Snow Park, Okunakayama Kogen, Onikoube Ski Resort, Palcall Tsumagoi Resort, Pippu Ski Resort, Shimokura, Snow Resort The Cupid of Romance, Takasu Snow Park, Tazawako, Togakushi Ski Resort, Togari Onsen Snow Resort, Washigatake Ski Resort, WhitePIA Takasu, Yuzawa Nakazato Snow Resort
- Norway (2): Norefjell Ski Resort, Stranda Ski Resort
- Scotland (2): Glencoe Mountain Resort, Glenshee Ski Centre
- Slovenia (1): The Krvavec Ski Resort
- Spain (1): Baqueira/Beret
- Sweden (3): Björkliden, Riksgränsen, Stöten i Sälen
- Switzerland (5): Bergbahnen Hohsaas, Engstligenalp, Leukerbad Torrent Ski Resort & Gemmi Resort, Pizol, Tschiertschen - Chur

### Cross-country-only centers (45, not in the app)
Bear Basin Nordic Center (ID), Bear Valley Adventure Company (CA), Bethel Village Trails (ME), Black Jack Cross Country Ski Club (BC), Caledonia Nordic Ski Club (BC), Carters XC Ski Center (ME), Catamount Outdoor Family Center (VT), Crosscut Mountain Sports Center (MT), Dog Creek Lodge & Nordic Center (MT), Eastman Cross Country (NH), Enchanted Forest XC (NM), Fort Kent Outdoor Center (ME), Franconia Village XC Ski Area (NH), Garnet Hill XC (NY), Great Glen Trails Outdoor Center (NH), Hardwood Ski and Bike (ON), Haymaker Nordic Center (CO), High Point XC Ski Center (NJ), Homestake Lodge (MT), Jackson XC (NH), Kimberley Nordic Club (BC), Manning Park XC (BC), Maplelag Resort (MN), Minocqua Winter Park (WI), Nelson Nordic Ski Club (BC), Nickel Plate Cross Country Ski Club (BC), Northern Maine Community Trails (ME), Osceola Tug Hill XC Ski Center (NY), Plain Valley Ski Trails (WA), Quarry Road Trails (ME), Rangeley Lakes Trail Center (ME), Rikert Nordic Center (VT), Scotts Cobble Nordic Center (NY), Sleepy Hollow (VT), Sovereign Lake Nordic Club (BC), Steamboat Ski Touring Center (CO), Telemark Nordic Center (BC), The Loppet (MN), Trapp Family Lodge (VT), Turpin Meadow Ranch (WY), White Grass Ski Touring (WV), White Pine Touring Nordic Center (UT), Whitehorse Nordic Centre (YT), Williams Lake Cross Country Ski Club (BC), Woodstock Nordic Center (VT)
