# Gramet

Phone web app that shows a vertical weather cross-section for a place or a route.

- **Ogimet chart** (GFS), fetched one at a time by `server.py` when you tap Draw.
- **Own charts** from AROME/ARPEGE, ICON, GFS or ECMWF data (Open-Meteo), with terrain.
- **METAR and TAF** ceilings drawn on the chart and compared with it.

- **Moving map** of France: airspace, airfields, reporting points, navaids and frequencies drawn as vectors from the [open flightmaps](https://www.openflightmaps.org) database, with GPS, route line and direct-to. `chart.py` makes `chart.json`; the server renews it by itself every 28-day cycle. Base map: OpenStreetMap through OpenFreeMap, drawn with MapLibre GL JS (BSD licence).
- **Best level for wind** (`trip.js`): finds the VFR level with the most tailwind or the least headwind (IFR can be chosen too, up to FL195). It leaves out levels in cloud or within 1,000 ft of it, with cloud in the way of the climb or descent, with icing, moderate turbulence, or too close to the ground, and says so when they have better wind. The airspeed is taken as the same at every level.
- **Turbulence forecast** (`trip.js`): from wind shear, stability, sun, gusts, hills and storms. On 80 US pilot reports of 26 Dec 2026 it told rough from smooth air with an AUC of 0.81. An estimate only.
- **What's here?**: tap the map for the airspace above that point, drawn as a slice from the ground to FL195, with classes, limits and frequencies. Untick a zone to take it off the map; the layers panel has a tick for each kind of airspace. Warnings stay on for hidden airspace. A restricted zone with the same shape and heights as a TMA, CTA or CTR is drawn once.
- **In-flight tools** (`fly.js`): terrain coloured against your height, glide range (still air, stopped by hills), side view ahead with terrain and airspace, shown and spoken warnings (terrain, airspace, active NOTAM zones), nearest airfields with direct-to, radio list with the nearest QNH, ruler, position in words, extended runway centrelines near the destination. Taxiways, aprons and buildings come from OpenStreetMap. Heights are GPS heights compared with chart limits, without pressure correction. No obstacles: not in the open data used here.
- **Obstacles and information frequencies**, from the French AIP (SIA), read by `chart.py` at each 28-day cycle: 13,463 wind turbines, masts and towers (50 m and higher, France only, no power lines) on the map and in the side view, red when they reach within 500 ft of your height; the right frequency for each flight information sector.
- **Windsocks** beside airfields when zoomed in: orange from the field's METAR, grey from the Météo-France model (Open-Meteo) where there is no report. One band for each 3 kt.
- **Circuits**: the traffic circuits of 376 airfields with their altitude, traced from the vector drawing of the SIA's VFR plates into `circuits.json` by `tools/circuits/run.sh`. A field is left out when its plate cannot be placed with certainty. At each new 28-day cycle the server drops the circuits whose plate has changed; run the script again to trace those. Each placement is tested: the drawn approaches must meet the real runways (median miss against OpenStreetMap 11 m). Plates whose own degree marks are off (17 of them, 40 to 220 m) carry a correction, `o`, also used by Plates on the map. Airfield frequencies, heights and positions are checked against the plates too: `FIX` in `chart.py`.
- **Missing airfields**: open flightmaps leaves out 26 French airfields, nearly all between Lyon, the Alps and the Ardeche (Vienne, Romans, Aubenas, Megeve...). `fields.json` holds them, read from the SIA's plates, with runway positions checked against OpenStreetMap; `chart.py` adds each one until open flightmaps has it.
- **Flight recorder** (`log.js`): Record in Tools keeps your flight on the phone (never sent), draws it and all past ones, and saves GPX. It works while the app is open: phones stop GPS when it is hidden. It goes on after a restart of the app within three hours and stops by itself after 30 minutes without moving.
- **Airfield weather**: a green V, orange M or red I on each airfield that sends a METAR (V: ceiling above 3,000 ft and more than 8 km; M: 1,000 to 3,000 ft or 5 to 8 km; I: below that).
- **Tabs** on the map: NOTAM, Weather (rain radar and reports), Airfields and Radio on the right, Tools on the left:
  - Rain: the last hour of radar from [RainViewer](https://www.rainviewer.com).
  - Plates: the VFR plate of the nearest airfield, from the SIA (DGAC), laid on the map by `plate.js`. A plate whose position is not certain is only shown as a page.
  - NOTAM: from SOFIA-Briefing (DGAC), with the time they were read. Circles are approximate; the text is what counts.
  - Traffic: [Open Glider Network](https://www.glidernet.org) and [adsb.fi](https://adsb.fi). Many aircraft are not shown. Not for collision avoidance.
  - Trip pill, satellite photo (IGN, zoomed in), runways at real size, climb, descent and forecast clouds in the side view.
  - Tracks (fluo purple): today's light aircraft (under 7 t, helicopters, gliders, microlights, paragliders, balloons) as thin lines. The feeds only give live positions, so `day.py` asks them every 30 seconds and joins the dots until midnight, in memory, without names or registrations. A new version starts the day again: Northflank stops the old one before the new one runs, so publish in the evening.

Run it with `python3 server.py` (no packages needed) and open http://localhost:8080, or build the `Dockerfile` (port 8080).
On GitHub Pages only the own charts, the map and the rain radar work: Ogimet, METAR, TAF, plates, NOTAM, traffic and tracks need the server.

Not an official briefing and not for navigation: NOTAM and traffic are incomplete, and SUP AIP outlines are not drawn. For personal use: please go easy on Ogimet, a free site.
