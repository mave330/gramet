# Gramet

Phone web app that shows a vertical weather cross-section for a place or a route.

- **Ogimet chart** (GFS), fetched one at a time by `server.py` when you tap Draw.
- **Own charts** from AROME/ARPEGE, ICON, GFS or ECMWF data (Open-Meteo), with terrain.
- **METAR and TAF** ceilings drawn on the chart and compared with it.

Run it with `python3 server.py` (no packages needed) and open http://localhost:8080, or build the `Dockerfile` (port 8080).
On GitHub Pages only the own charts work, because Ogimet, METAR and TAF need the server.

Not an official briefing. For personal use: please go easy on Ogimet, a free site.
