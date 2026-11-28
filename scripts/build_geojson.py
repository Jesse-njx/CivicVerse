"""Build the bundled, simplified St. Jacobs GeoJSON from an Overpass API export.

Usage: python scripts/build_geojson.py <overpass_raw.json> <out_dir>

Data (c) OpenStreetMap contributors, ODbL 1.0. See docs/assets.md.
Output:
  st-jacobs-base.geojson  roads / rail / water / parks / buildings (display only)
  osm-pois.json           named POIs used as candidate place/business records
"""
import json
import sys

raw_path, out_dir = sys.argv[1], sys.argv[2]
raw = json.load(open(raw_path))
els = raw["elements"]

def r(v):
    return round(v, 5)

def line(geom):
    return [[r(p["lon"]), r(p["lat"])] for p in geom]

feats = []
pois = []
ROAD_CLASS = {
    "motorway": "major", "trunk": "major", "primary": "major", "secondary": "major",
    "tertiary": "medium", "unclassified": "minor", "residential": "minor", "living_street": "minor",
    "service": "service", "footway": "path", "path": "path", "cycleway": "path", "track": "path",
    "pedestrian": "path", "steps": "path",
}
for e in els:
    t = e.get("tags", {})
    if e["type"] == "way" and "geometry" in e:
        g = line(e["geometry"])
        closed = len(g) > 3 and g[0] == g[-1]
        props = {"osm_id": f"way/{e['id']}"}
        if "name" in t:
            props["name"] = t["name"]
        if "highway" in t and t["highway"] in ROAD_CLASS:
            props.update(layer="road", cls=ROAD_CLASS[t["highway"]])
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "LineString", "coordinates": g}})
        elif "railway" in t and t["railway"] in ("rail", "preserved", "disused", "abandoned"):
            props.update(layer="rail", status=t["railway"])
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "LineString", "coordinates": g}})
        elif "waterway" in t:
            props.update(layer="waterway", cls=t["waterway"])
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "LineString", "coordinates": g}})
        elif closed and t.get("natural") == "water":
            props.update(layer="water")
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "Polygon", "coordinates": [g]}})
        elif closed and (t.get("leisure") in ("park", "pitch", "playground", "sports_centre") or t.get("landuse") in ("grass", "recreation_ground", "forest", "meadow")):
            props.update(layer="green", cls=t.get("leisure") or t.get("landuse"))
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "Polygon", "coordinates": [g]}})
        elif closed and "building" in t:
            props.update(layer="building", kind=t["building"])
            # Only real, mapped heights are kept as "measured". Everything else is flagged illustrative.
            h = None
            try:
                if "height" in t:
                    h = float(str(t["height"]).replace("m", "").strip())
                elif "building:levels" in t:
                    h = float(t["building:levels"]) * 3.2
            except ValueError:
                h = None
            if h is not None:
                props["height_m"] = round(h, 1)
                props["height_source"] = "osm"
            else:
                props["height_source"] = "illustrative"
            feats.append({"type": "Feature", "properties": props, "geometry": {"type": "Polygon", "coordinates": [g]}})
    if "name" in t and any(k in t for k in ("amenity", "tourism", "shop", "leisure", "historic")):
        if e["type"] == "node":
            lat, lon = e["lat"], e["lon"]
        elif "geometry" in e:
            lat = sum(p["lat"] for p in e["geometry"]) / len(e["geometry"])
            lon = sum(p["lon"] for p in e["geometry"]) / len(e["geometry"])
        else:
            continue
        keep = {k: v for k, v in t.items() if k in (
            "name", "amenity", "tourism", "shop", "leisure", "historic", "addr:street", "addr:housenumber",
            "website", "opening_hours", "wheelchair")}
        pois.append({"osm_id": f"{e['type']}/{e['id']}", "lat": r(lat), "lon": r(lon), "tags": keep})

fc = {
    "type": "FeatureCollection",
    "attribution": "(c) OpenStreetMap contributors, ODbL 1.0",
    "osm_base_timestamp": raw.get("osm3s", {}).get("timestamp_osm_base"),
    "features": feats,
}
json.dump(fc, open(f"{out_dir}/st-jacobs-base.geojson", "w"), separators=(",", ":"))
json.dump({"attribution": fc["attribution"], "osm_base_timestamp": fc["osm_base_timestamp"], "pois": pois},
          open(f"{out_dir}/osm-pois.json", "w"), indent=1)
from collections import Counter
print(len(feats), Counter(f["properties"]["layer"] for f in feats), len(pois))
