# Timeline Atlas

**[Open Timeline Atlas →](https://byohros6.github.io/timeline-atlas/)**

A fast, privacy-first interactive dashboard for your **Google Maps Timeline (`Timeline.json`)** export — visualize every drive, flight, ride, and walk in distinct colors, replay your year chronologically, explore your Wrapped stats, compare years side-by-side, and export shareable PNG posters.

**100% local & zero tracking:** There is no backend, no database, no cookies, and no analytics. When you load a `Timeline.json` file, it is parsed strictly in your browser using a background Web Worker and never uploaded anywhere.

## Features

- **Interactive Map**: Powered by MapLibre GL JS and keyless OpenFreeMap vector tiles (Dark & Light themes).
- **Color routes by**:
  - **Each trip** — distinct hue for every individual drive/trip (with shuffle)
  - **Mode** — Drive, Flight (great-circle arcs), Motorcycle, Cycling, Walking, Transit, Water
  - **Month**, **Timeline** (chronological gradient), or **Year**
- **Route Density Heatmap**: Toggle a glowing heatmap layer to see your hottest travel corridors.
- **Full curved road routes in the browser**: A dedicated Web Worker (`js/parser-worker.js`) parses large `Timeline.json` exports off the main thread, matches `timelinePath` GPS points with binary search, and simplifies routes with Douglas-Peucker.
- **Wrapped view**: Total distance, Earth-laps equivalent, **Year-over-Year comparison**, distance by mode & month, **interactive daily movement heatmap** (hover for per-day breakdown, click to jump to that day on the map), hour/weekday rhythms, and record cards with **Show on map**.
- **Share cards (PNG)**: Export either a **Landscape (`1200×675`)** poster or a vertical **Story (`1080×1920`)** card featuring your real route silhouette.
- **Custom place labels**: Rename frequent coordinates locally (stored in `localStorage`, with one-click reset).
- **Trip Log**: Searchable, sortable trip table with CSV export.
- **On-demand place lookup**: Clicking *Look up place names* in the Trip Inspector queries OpenStreetMap Nominatim for just that single trip's start and end coordinates.

## How to export your `Timeline.json`

### iPhone / iPad
1. Open **Google Maps → profile icon → Your Timeline**.
2. Tap the **⋯** menu → **Location & privacy settings → Export Timeline data**.
3. Save `Timeline.json` and drag & drop it onto [Timeline Atlas](https://byohros6.github.io/timeline-atlas/).

### Android
1. Open **Settings → Location → Location Services → Timeline** (or Google Maps → profile icon → **Your Timeline**).
2. Tap **Export Timeline data** and save `Timeline.json`.
3. Drag & drop it onto [Timeline Atlas](https://byohros6.github.io/timeline-atlas/).

## Running locally (optional Python preprocessor)

For ultra-fast local loading of massive 100+ MB archives:

```bash
python scripts/process_timeline.py "path/to/Timeline.json"
python start.py
```

On Windows, double-click `start.bat`. `data/timeline_data.json` is gitignored so your personal location history is never committed.

## License

[MIT](LICENSE)
