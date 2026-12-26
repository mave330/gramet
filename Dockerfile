FROM python:3.13-alpine
WORKDIR /app
COPY server.py chart.py chart.json index.html app.js map.js maplibre-gl.js maplibre-gl.css sw.js airports.txt manifest.webmanifest icon-180.png icon-192.png icon-512.png ./
USER nobody
EXPOSE 8080
CMD ["python3", "server.py"]
