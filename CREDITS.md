# Credits

Data, imagery and footage used by Cascade, with their licences.

| What | Source | Licence | Where it is used |
|---|---|---|---|
| Infrastructure, roads, rivers | © OpenStreetMap contributors, via the Overpass API | ODbL 1.0 | `public/data/*.json` |
| Basemap tiles | OpenFreeMap (OpenMapTiles schema, OSM data) | ODbL data, free service | Dashboard map |
| Elevation | AWS open Terrain Tiles, Terrarium encoding (https://registry.opendata.aws/terrain-tiles/) | Various open sources; see the registry page | City files |
| Landing footage | "Obere Schleuse in Thun" by Nachtbold, https://commons.wikimedia.org/wiki/File:Obere_Schleuse_in_Thun.webm (trimmed, graded) | CC0 1.0 | `public/media/hero.mp4`, `public/media/hero-poster.jpg` |
| Sky footage | "2011-08-05 21-45-00-timelapse-clouds-seloncourt" by Thomas Bresson, https://commons.wikimedia.org/wiki/File:2011-08-05_21-45-00-timelapse-clouds-seloncourt.ogv (cropped, colour graded, looped) | CC BY 3.0 | `public/media/sky.mp4`, `public/media/sky-poster.jpg` |
| Forecast and river discharge | Open-Meteo forecast and Flood APIs (GloFAS, Copernicus EMS) | CC BY 4.0 | `/api/hazard` (live, not stored) |
| Fonts | Stack Sans Headline and Stack Sans Text, Google Fonts | SIL Open Font License | Whole site and explainer video |

## Explainer video (`public/video/`)

| What | Source | Licence |
|---|---|---|
| Flood footage | "Leine flood Hemmingen 2017-07-28 L 389, K 221 crossing" by Marsupium, https://commons.wikimedia.org/wiki/File:Leine_flood_Hemmingen_2017-07-28_L_389,_K_221_crossing.webm (trimmed, graded) | CC0 1.0 |
| Night skyline | "City skyline (time lapse)", https://commons.wikimedia.org/wiki/File:City_skyline_(time_lapse).webm (trimmed, graded) | CC BY 3.0 |
| Sluice footage | "Obere Schleuse in Thun" by Nachtbold, https://commons.wikimedia.org/wiki/File:Obere_Schleuse_in_Thun.webm (trimmed, graded, blurred) | CC0 1.0 |
| Closing sky | Same Seloncourt cloud timelapse as the site, by Thomas Bresson | CC BY 3.0 |
| Music | "Ambient Documentary Build up" by tyops, https://freesound.org/people/tyops/sounds/388321 (excerpt) | CC BY 4.0 |
| Sound effects | "Amplifier Snap Button 1_4", "1_5", "1_1" by Joao_Janz, https://freesound.org/people/Joao_Janz/ | CC0 1.0 |
| Voiceover | Generated with Gnani Vachana text-to-speech (voice: Kaveri), English | Generated for this project |
| App scenes | Screen recordings of the running Cascade dashboard | This project |

Every number in the video is the engine's output for Pune and is labelled as a simulated scenario.

## Statistics

Cascade shows no real-world statistics. Every number on the site is a simulated output of the engine on the data above, labelled as a simulated scenario.

## Two-minute explainer (`video/explainer/`, served as `public/video/cascade-explainer.mp4`)

| What | Source | Licence |
|---|---|---|
| Flood footage | Russian River (Missvain), Garonne (Pierre-Selim Huard), Leine (Marsupium), cyclone eye (CSU/CIRA & NOAA), night lights (NASA), city skyline; all via Wikimedia Commons, as listed for the films above and below | CC0 / CC BY / public domain |
| Saidapet model | 2,899 buildings, 357 roads and the Adyar from OpenStreetMap; heights from OSM where tagged (69), otherwise assumed (2 or 4 floors) | ODbL |
| City network | `public/data/chennai.json` (OpenStreetMap, ChennaiGTFS) | ODbL / PDDL |
| Voice | Gnani Vachana TTS, voice Kaveri (timbre v2.5) | Generated for this project |
| Music | "Cinematic Ambient" by Matio888, https://freesound.org/people/Matio888/sounds/795808 | CC BY 4.0 |
| App scenes | Screen recordings of the live Cascade site | This project |
| Style reference | The projection-mapped white model and transit-map grammars in Lemo-Opuscar's style library; ideas only, no code or assets used | — |

## YouTube walkthrough (`video/youtube/`, not served by the site)

| What | Source | Licence |
|---|---|---|
| Lightning storm | "Lightning storm over Colorado, USA" by NathanScientific, Wikimedia Commons | CC0 1.0 |
| River flooding | "2022-01-11 Garonne River Overflow 5472" by Pierre-Selim Huard, Wikimedia Commons | CC BY 4.0 |
| River flooding | "Russian River flooding in Monte Rio - January 2023" by Missvain, Wikimedia Commons | CC BY 4.0 |
| Cyclone eye | "Tropical Cyclone Dudzai's Eye (CIRA 2026-01-12)", JPSS imagery: CSU/CIRA & NOAA, Wikimedia Commons | Public domain |
| Night lights | "Dark Nights in Georgia", NASA Earth Observatory, Wikimedia Commons | Public domain |
| Flood, skyline, sluice, sky | As listed for the explainer video above | CC0 / CC BY 3.0 |
| Music | "Cinematic Ambient" by Matio888, https://freesound.org/people/Matio888/sounds/795808 | CC BY 4.0 |
| App scenes | Screen recordings of the live Cascade site | This project |
| Speakers | Sahil and Pranav, recorded by the team | This project |

## Mobility model references

- Pregnolato, M., Ford, A., Wilkinson, S. M. and Dawson, R. J. (2017). The impact of flooding on road transport: a depth-disruption function. *Transportation Research Part D*, 55, 67–81. Used for how shallow water slows vehicles.
- Joyner, W. B. and Boore, D. M. (1981). Peak horizontal acceleration and velocity from strong-motion records including records from the 1979 Imperial Valley, California, earthquake. *Bulletin of the Seismological Society of America*, 71(6), 2011–2038. Used for how shaking falls with distance.
- Transit lines: OpenStreetMap route relations (ODbL), or a GTFS feed supplied with an imported dataset.
- Barnes, R., Lehman, C. and Mulla, D. (2014). Priority-Flood: an optimal depression-filling and watershed-labeling algorithm for digital elevation models. *Computers & Geosciences*, 62, 117–127. Used for the rain waterlogging (blue spot) screen.
- Past-flood checks: World Weather Attribution, India Water Portal, Deccan Chronicle, Business Standard (PTI), Citizen Matters, Down To Earth, Wikipedia and Universitat Politècnica de València, linked from the dashboard panel and `lib/mobility/replay.ts`.
- Chennai public transport: [ChennaiGTFS](https://github.com/ungalsoththu/ChennaiGTFS) by UngalSoththu (MTC buses, CMRL metro, Southern Railway suburban), ODbL/PDDL. The 187 most frequent bus routes running in the area are kept, with all metro and rail lines.
