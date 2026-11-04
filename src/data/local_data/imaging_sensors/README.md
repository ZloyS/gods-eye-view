# Imaging sensor pack

Swath widths and ground resolutions for 46 Earth-observation platforms and
constellations, matched to satellites by NORAD catalog number or by their
CelesTrak name. The orbital view draws a satellite's sensor swath to scale and
lets it zoom past 8x only as far as that swath (`src/layers/satellites/sensors.js`,
`src/data/imagingSensors.js`, `orbitalMaxZoom` in `src/cockpitOrbital.js`).

| File | Content | Entries |
|------|---------|---------|
| `imaging_sensors.json` | Platform, match rule, operator, instruments, altitude, imaging modes (swath km, best ground resolution m), narrowest standard swath, sources, unverified fields | 46 |

**Compiled:** 2026-11-04, by hand from the pages cited per entry (`sources`).
Each match pattern was checked against CelesTrak's active list that day.
Altitude is the nominal value from a cited source; where none was found it is
the median altitude of the matching satellites from CelesTrak GP data, noted in
`unverified`. The app zooms on the live altitude, not this one.

**Narrowest standard swath** is the narrowest continuous standard imaging swath
or scene width (cross-track). Sampling modes such as SAR wave vignettes are
left out.

**Unverified values.** A value not confirmed on an opened page is named in the
entry's `unverified` list. `swathConfirmed` is false when the narrowest swath is
missing or unverified; such a platform keeps the base 1–8x zoom steps:

- Landsat 9 (swath inferred from Landsat 8), ResourceSat-2 (LISS-3 swath),
  SuperView Neo-1 (12 km from search snippets only), BlackSky and Meteosat
  MTG FCI (no swath found).
- Gaofen-1: no CRESDA page could be opened; the values are eoPortal's and are
  marked unverified.
- Gaofen-2: no CRESDA page could be opened; eoPortal's 45.3 km is kept for the
  strip but marked unverified, as for Gaofen-1, so it stays at 8×.

## Sources and licences

The values are individual specification facts, each cited from the
operator's or agency's official pages listed per entry in `sources`. No text or
images are copied. The main sources:

- **Operator and agency pages and spec sheets** (NASA, USGS, NOAA/NESDIS,
  ESA SentiWiki and Earth Online, EUMETSAT, JAXA, ISRO/NRSC, INPE, CSA, DLR,
  JMA, Planet, Vantor/Maxar via European Space Imaging, Airbus via the
  Disasters Charter, ICEYE, Capella, Umbra, Satellogic, Chang Guang).
- **eoPortal** (ESA): cited for facts where the operator's own page could not
  be reached (Gaofen-1, Gaofen-2 and a few others).
- **Copernicus Data Space Ecosystem** (SuperView-1 mission page): used only to
  corroborate SuperView-1's 12 km swath. The portal's terms limit its content
  to non-commercial use and forbid redistribution and derivative works
  (https://dataspace.copernicus.eu/terms-and-conditions), so no value rests on
  it alone. Its Contributing Missions catalogue lists few missions and gives no
  swath for most of them.
- **CEOS MIM Database** (https://database.eohandbook.com): CC BY 4.0 since
  7 September 2026, with the credit "CEOS MIM Database,
  https://database.eohandbook.com". No entry relies on it yet; credit it if
  values are taken from it later.

Listed in DATA_SOURCES.md and in the app's Data attribution popover.
