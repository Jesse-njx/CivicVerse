# Assets, data and credits

Every image, dataset and font shipped with CivicVerse, with its licence. Photos are shown with an on-image credit
(author and licence) wherever they appear.

## Photos (Wikimedia Commons)

Downloaded on 2026-11-28 from Wikimedia Commons, resized and converted to WebP (a full size and a `-sm` 720 px
version, both in `apps/web/public/photos/`). Metadata, including author and licence, is in
`fixtures/st-jacobs/photos.json`. Resizing and format conversion are the only changes.

| File | Original title | Author | Licence | Source |
|---|---|---|---|---|
| `/photos/home-hardware-building-st-jacobs-ontario.webp` | Home Hardware building St Jacobs Ontario.jpg | Saskia2586 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:Home_Hardware_building_St_Jacobs_Ontario.jpg) |
| `/photos/st-jacobs-40422144210.webp` | St. Jacobs (40422144210).jpg | J Yochem | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | [Commons](https://commons.wikimedia.org/wiki/File:St._Jacobs_(40422144210).jpg) |
| `/photos/st-jacobs-41328726405.webp` | St. Jacobs (41328726405).jpg | J Yochem | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | [Commons](https://commons.wikimedia.org/wiki/File:St._Jacobs_(41328726405).jpg) |
| `/photos/st-jacobs-millrace-trail-in-2005.webp` | St. Jacobs Millrace Trail in 2005.jpg | Tudor Costache | [CC BY 2.5](https://creativecommons.org/licenses/by/2.5) | [Commons](https://commons.wikimedia.org/wiki/File:St._Jacobs_Millrace_Trail_in_2005.jpg) |
| `/photos/st-james-evangelical-lutheran-church-st-jacobs-on.webp` | St. James Evangelical Lutheran Church - St. Jacobs, ON.jpg | JFVoll | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:St._James_Evangelical_Lutheran_Church_-_St._Jacobs,_ON.jpg) |
| `/photos/st-jacobs-aerial.webp` | St Jacobs Aerial.jpg | Saskia2586 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_Aerial.jpg) |
| `/photos/st-jacobs-downtown.webp` | St Jacobs Downtown.jpg | Saskia2586 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_Downtown.jpg) |
| `/photos/st-jacobs-farmers-market.webp` | St Jacobs Farmers Market.jpg | Saskia2586 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_Farmers_Market.jpg) |
| `/photos/st-jacobs-grill-stone-crock-restaurant.webp` | St Jacobs Grill & Stone Crock Restaurant.jpg | Sylvia Fox McCarthy Bevan | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_Grill_%26_Stone_Crock_Restaurant.jpg) |
| `/photos/st-jacobs-schoolhouse-theatre-official.webp` | St Jacobs Schoolhouse Theatre Official.jpg | Demktg | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_Schoolhouse_Theatre_Official.jpg) |
| `/photos/st-jacobs-village-south-end.webp` | St Jacobs village south end.jpg | Sylvia Fox McCarthy Bevan | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:St_Jacobs_village_south_end.jpg) |
| `/photos/waterloo-central-railway-bridge.webp` | Waterloo Central Railway Bridge.JPG | UKWikiGuy | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:Waterloo_Central_Railway_Bridge.JPG) |
| `/photos/yellow-th-and-b-train-car-in-st-jacobs-ontario.webp` | Yellow TH and B train car in St Jacobs, Ontario.jpg | User:Saforrest | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons](https://commons.wikimedia.org/wiki/File:Yellow_TH_and_B_train_car_in_St_Jacobs,_Ontario.jpg) |

### Sample report photo (not St. Jacobs)

| File | Original title | Author | Licence | Source |
|---|---|---|---|---|
| `/demo/sample-streetlight.jpg` | Damaged public street light, Feijenoord, Rotterdam (2021) 01.jpg | Donald Trung Quoc Don | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons](https://commons.wikimedia.org/wiki/File:Damaged_public_street_light,_Feijenoord,_Rotterdam_(2021)_01.jpg) |

Used only by the **Use the sample street-light photo** button in the report wizard. The wizard says it shows a street
light in Rotterdam, not St. Jacobs. It was downscaled to 1280 px wide.

## Map and place data

- **OpenStreetMap** data © OpenStreetMap contributors, available under the
  [Open Database Licence (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). An Overpass API export of the
  St. Jacobs area (base timestamp 2026-11-28T06:20:21Z) was converted by `scripts/build_geojson.py` into
  `fixtures/geo/st-jacobs-base.geojson` (roads, rail, waterways, water, green space, building footprints) and
  `fixtures/geo/osm-pois.json` (named points of interest used for places and the business directory).
  This is a derived database under the ODbL. Attribution is shown on every map.
- **Building heights:** only buildings with an OSM `height` or `building:levels` tag (3 in this extract) use a mapped
  height. All other 3D heights are illustrative estimates and are labelled that way in the UI.
- **OpenFreeMap** (https://openfreemap.org) provides the optional online vector basemap (keyless). The default and
  offline map is drawn from the bundled OSM extract with CivicVerse's own style.

## Official information

Service summaries, contacts, fees (dog licences only), the winter parking ban and four event listings were summarised
in our own words from pages on www.woolwich.ca and www.regionofwaterloo.ca. Each record links to its page and shows
the date we checked it (`fixtures/st-jacobs/sources.json`, with a SHA-256 of the fetched page text). The official
page always prevails. CivicVerse is not affiliated with either government.

## Sample (fictional) content

Seven events, one announcement and seven tickets are invented for the demo. They are labelled "Sample" in the UI and
`is_sample` in the API. Sample people are "Alex (sample resident A)", "Blair (sample resident B)", "Sam (sample staff -
Operations)", "Pat (sample staff - Parks)" and "Avery (sample admin)".

## Fonts (bundled via @fontsource, SIL Open Font License 1.1)

- Fraunces (Undercase Type)
- Atkinson Hyperlegible (Braille Institute)
- JetBrains Mono (JetBrains)

## Icons and logo

- Interface icons: [Lucide](https://lucide.dev) (ISC licence). Map marker icons are simple inline SVGs drawn for this project.
- `apps/web/public/logo.svg`: original mark made for CivicVerse.
