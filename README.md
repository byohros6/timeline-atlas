# Timeline Atlas

A fast, privacy-first interactive dashboard for your **Google Maps Timeline (`Timeline.json`)** export — visualize every drive, flight, ride, and walk in distinct colors, replay your year chronologically, explore your Wrapped stats, and export a shareable PNG poster.

**100% local & zero tracking:** There is no backend, no database, no cookies, and no analytics. When you load a `Timeline.json` file, it is parsed entirely in your browser memory and never uploaded anywhere.

## Features

- **Interactive Map**: Powered by MapLibre GL JS and keyless OpenFreeMap vector tiles (Dark & Light themes).
- **Color routes by**:
  - **Each trip** — distinct hue for every individual drive/trip (with shuffle)
  - **Mode** — Drive, Flight (great-circle arcs), Motorcycle, Cycling, Walking, Transit, Water
  - **Month**, **Timeline** (chronological gradient), or **Year**
- **Timeframe filtering & replay**: Switch between any year, All Time, Last 90/30 days, custom date ranges, or click a month bar on the sparkline. Hit Play (`1×` / `3×` / `8×`) to animate your routes.
- **Wrapped view**: Total distance, Earth-laps equivalent, distance by mode & month, **interactive daily movement heatmap** (hover for per-day breakdown, click to jump to that day on the map), hour/weekday rhythms, and record cards with **Show on map**.
- **Share card (PNG)**: Export a crisp `1200×675` summary poster featuring your real route silhouette.
- **Trip Log**: Searchable, sortable trip table with CSV export.
- **On-demand place lookup**: Clicking *Look up place names* in the Trip Inspector queries OpenStreetMap Nominatim for just that single trip's start and end coordinates.

## How to export your `Timeline.json`

### Android
1. Open **Settings → Location → Location Services → Timeline** (or Google Maps → profile icon → **Your Timeline**).
2. Tap **Export Timeline data** and save `Timeline.json`.

### iPhone / iPad
1. Open **Google Maps → profile icon → Your Timeline**.
2. Tap the **⋯** menu → **Location & privacy settings → Export Timeline data**.

Then drag & drop `Timeline.json` anywhere onto Timeline Atlas (or click **Load JSON** in the top bar).

## Running locally (optional preprocessor for huge 50+ MB files)

For very large multi-year exports, you can pre-compress your file locally into `data/timeline_data.json` (which is gitignored):

```bash
python scripts/process_timeline.py "path/to/Timeline.json"
python start.py
```

On Windows you can also double-click `start.bat`.

## License

MIT
