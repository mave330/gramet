# Gramet

Phone web app that shows a vertical weather cross-section for a place or a route.

- **Ogimet chart** (GFS), fetched one at a time by `server.py` when you tap Draw.
- **Own charts** from AROME/ARPEGE, ICON, GFS or ECMWF data (Open-Meteo), with terrain.
- **METAR and TAF** ceilings drawn on the chart and compared with it.

- **Moving map** of France: airspace, airfields, reporting points, navaids and frequencies drawn as vectors from the [open flightmaps](https://www.openflightmaps.org) database, with GPS, route line and direct-to. `chart.py` makes `chart.json`; the server renews it by itself every 28-day cycle. Base map: OpenStreetMap through OpenFreeMap, drawn with MapLibre GL JS (BSD licence).
- **Side panel** on the map (blue handle on the left):
  - Rain: the last hour of radar from [RainViewer](https://www.rainviewer.com).
  - Plates: the VFR plate of the nearest airfield, from the SIA (DGAC), laid on the map by `plate.js`. A plate whose position is not certain is only shown as a page.
  - NOTAM: from SOFIA-Briefing (DGAC), with the time they were read. Circles are approximate; the text is what counts.
  - Traffic: [Open Glider Network](https://www.glidernet.org) and [adsb.fi](https://adsb.fi). Many aircraft are not shown. Not for collision avoidance.

Run it with `python3 server.py` (no packages needed) and open http://localhost:8080, or build the `Dockerfile` (port 8080).
On GitHub Pages only the own charts, the map and the rain radar work: Ogimet, METAR, TAF, plates, NOTAM and traffic need the server.

Not an official briefing and not for navigation: NOTAM and traffic are incomplete, and SUP AIP outlines are not drawn. For personal use: please go easy on Ogimet, a free site.
