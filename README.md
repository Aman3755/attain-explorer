# ATTAIN Project — Demographic Explorer

Interactive map of Shelby County, Tennessee block-group-level demographics for transit planning analysis.

**Live demo:** https://aman3755.github.io/attain-explorer/

## What's here

A self-contained, browser-based mapping tool that lets you:

- View 23 demographic layers (poverty, transit need composite, vehicle availability, race/ethnicity, age, income, education, density, commute mode)
- Select block groups via click, paint, rectangle, polygon, free-area (area-weighted), or buffer (radius around a point)
- Maintain multiple named selection sets (A/B/C…) for comparison
- Filter BGs by attribute thresholds
- Overlay MATA bus routes & stops (GTFS)
- Import a shapefile/GeoJSON to either select BGs inside or use as a free-form analysis area
- Export selection as CSV, GeoJSON, or Shapefile (both per-BG and dissolved)
- Search addresses (Nominatim)
- Switch basemaps (Light / Dark / Streets / Satellite)
- Share state via URL

## Data sources

- **Demographics:** American Community Survey 5-year 2019–2023 (Census Bureau, block-group level)
- **Geometry:** TIGER/Line 2023 (Census Bureau)
- **Disability:** B18101 (tract-level, allocated to BGs by population share — Census doesn't publish at BG level)
- **Transit Need Index:** composite z-score blend of % poverty, % zero-vehicle, % minority, % seniors, % disabled, % LEP
- **Transit overlays:** MATA GTFS feed

## Stack

100% static, browser-only. No server. Leaflet + Turf.js + chroma.js + shpjs + shp-write.
