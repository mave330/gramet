FROM python:3.13-alpine
WORKDIR /app
COPY server.py live.py day.py chart.py chart.json fields.json circuits.json index.html app.js map.js extra.js trip.js fly.js plate.js log.js alert.js plan.js pdf.min.mjs pdf.worker.min.mjs maplibre-gl.js maplibre-gl.css sw.js airports.txt manifest.webmanifest icon-180.png icon-192.png icon-512.png ./
USER nobody
EXPOSE 8080
CMD ["python3", "server.py"]
