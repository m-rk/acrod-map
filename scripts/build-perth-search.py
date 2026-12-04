"""Build the Perth search index from a BBBike OSM XML extract and ABS suburb GeoJSON."""

import argparse
import gzip
import json
import math
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

STREETS = {"primary", "secondary", "tertiary", "residential", "living_street", "unclassified",
           "pedestrian", "service", "trunk", "motorway"}
PLACES = {"city", "town", "suburb", "quarter", "neighbourhood", "village", "locality"}
POIS = {"arts_centre", "cinema", "clinic", "community_centre", "ferry_terminal", "hospital",
        "library", "marketplace", "place_of_worship", "school", "theatre", "townhall", "university",
        "bus_station", "college", "police"}
KINDS = ("Address", "Street", "Place", "Suburb")
CELL_SIZE = 0.025


def grid_cell(latitude, longitude):
    return math.floor(latitude / CELL_SIZE), math.floor(longitude / CELL_SIZE)


def inside(latitude, longitude, ring):
    return sum((a[1] > latitude) != (b[1] > latitude)
               and longitude < a[0] + (b[0] - a[0]) * (latitude - a[1]) / (b[1] - a[1])
               for a, b in zip(ring, ring[1:])) % 2 == 1


def suburb_lookup(path):
    grid = defaultdict(list)
    for feature in json.loads(path.read_text())["features"]:
        geometry = feature["geometry"]
        polygons = geometry["coordinates"]
        if geometry["type"] == "Polygon":
            polygons = [polygons]
        name = feature["properties"]["sal_name_2021"].removesuffix(" (WA)")
        for rings in polygons:
            longitudes, latitudes = zip(*rings[0])
            south, west = grid_cell(min(latitudes), min(longitudes))
            north, east = grid_cell(max(latitudes), max(longitudes))
            for row in range(south, north + 1):
                for column in range(west, east + 1):
                    grid[row, column].append((name, rings))

    def suburb(latitude, longitude):
        for name, (outer, *holes) in grid.get(grid_cell(latitude, longitude), ()):
            if inside(latitude, longitude, outer) and not any(inside(latitude, longitude, hole) for hole in holes):
                return name
        return ""

    return suburb


def midpoint(points):
    if points[0] == points[-1] and len(points) > 1:
        return tuple(sum(axis) / (len(points) - 1) for axis in zip(*points[:-1]))
    segments = [math.dist(a, b) for a, b in zip(points, points[1:])]
    remaining = sum(segments) / 2
    for a, b, length in zip(points, points[1:], segments):
        if length and remaining <= length:
            return tuple(start + (end - start) * remaining / length for start, end in zip(a, b))
        remaining -= length
    return points[0]


def search_index(extract, suburb):
    nodes = {}
    records = {}
    streets = {}

    def add(kind, title, tags, point):
        area = tags.get("addr:suburb") or suburb(*point)
        postcode = tags.get("addr:postcode", "")
        # Use a shared address key so a building's point and outline are not listed twice.
        key = (kind, title.casefold(), area.casefold())
        if key not in records or (postcode and not records[key][3]):
            records[key] = [kind, title, area, postcode, *map(lambda value: round(value, 6), point)]

    def entries(tags, point):
        number = tags.get("addr:housenumber")
        road = tags.get("addr:street") or tags.get("addr:place")
        if number and road:
            add(0, f"{number} {road}", tags, point)
        name = tags.get("name")
        if not name:
            return
        if tags.get("place") in PLACES:
            add(3, name, tags, point)
        elif (tags.get("amenity") in POIS or tags.get("tourism") in {"museum", "attraction", "zoo", "gallery"}
              or tags.get("leisure") in {"park", "garden", "sports_centre", "stadium"}
              or tags.get("railway") == "station" or tags.get("shop") == "mall"
              or (tags.get("shop") == "supermarket" and tags.get("brand") != name)):
            add(2, name, tags, point)

    with gzip.open(extract, "rb") as stream:
        parser = ET.iterparse(stream, events=("start", "end"))
        _, root = next(parser)
        for event, item in parser:
            if event != "end" or item.tag not in {"node", "way", "relation"}:
                continue
            tags = {tag.attrib["k"]: tag.attrib["v"].strip() for tag in item.iterfind("tag")}
            if item.tag == "node":
                point = float(item.attrib["lat"]), float(item.attrib["lon"])
                nodes[int(item.attrib["id"])] = point
                if tags:
                    entries(tags, point)
            elif item.tag == "way" and tags:
                if ("name" in tags or "addr:housenumber" in tags):
                    points = [nodes.get(int(ref.attrib["ref"])) for ref in item.iterfind("nd")]
                    if points and all(points):
                        point = midpoint(points)
                        entries(tags, point)
                        if tags.get("name") and tags.get("highway") in STREETS:
                            name = tags["name"]
                            area = suburb(*point)
                            key = name.casefold(), area.casefold()
                            length = sum(math.dist(a, b) for a, b in zip(points, points[1:]))
                            if key not in streets or length > streets[key][0]:
                                streets[key] = length, name, area, point
            root.clear()

    for _, name, area, point in streets.values():
        add(1, name, {"addr:suburb": area}, point)
    return [records[key] for key in sorted(records)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extract", type=Path)
    parser.add_argument("suburbs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--retrieved", required=True)
    args = parser.parse_args()
    rows = search_index(args.extract, suburb_lookup(args.suburbs))
    metadata = {
        "attribution": "© OpenStreetMap contributors",
        "license": "https://opendatacommons.org/licenses/odbl/1-0/",
        "source": "https://download.bbbike.org/osm/bbbike/Perth/",
        "retrieved": args.retrieved,
        "suburbs": {
            "attribution": "Australian Bureau of Statistics",
            "source": "https://geo.abs.gov.au/arcgis/rest/services/ASGS2021/SAL/MapServer",
            "license": "https://creativecommons.org/licenses/by/4.0/",
        },
        "kinds": KINDS,
        "columns": ["kind", "name", "suburb", "postcode", "latitude", "longitude"],
    }
    compact = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    shards = defaultdict(list)
    for row in rows:
        key = row[1][0] if row[0] == 0 and row[1][0] in "0123456789" else "places"
        shards[key].append(row)
    args.output.mkdir(parents=True, exist_ok=True)
    for key in ["places", *"0123456789"]:
        with (args.output / (key + ".json")).open("w") as output:
            output.write(compact(metadata)[:-1] + ',"locations":[\n')
            output.write(",\n".join(map(compact, shards[key])) + "\n]}\n")
    print(f"{len(rows):,} locations written")


if __name__ == "__main__":
    main()
