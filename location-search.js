"use strict";

const placesByShard = new Map();

function loadPlaceShard(shard, version) {
  if (placesByShard.has(shard)) return placesByShard.get(shard);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const query = version ? "?v=" + encodeURIComponent(version) : "";
  const request = fetch("sources/search/" + shard + ".json" + query, { signal: controller.signal })
    .then(response => {
      if (!response.ok) throw new Error("Location index unavailable");
      return response.json();
    })
    .then(({ locations, kinds }) => locations.map(([kind, name, suburb, postcode, latitude, longitude]) => ({
      kind: kinds[kind],
      name,
      suburb,
      postcode,
      point: [latitude, longitude],
      title: normaliseSearch(name),
      words: normaliseSearch([name, suburb, postcode].join(" ")).split(" "),
    })))
    .catch(error => {
      placesByShard.delete(shard);
      throw error;
    })
    .finally(() => clearTimeout(timeout));
  placesByShard.set(shard, request);
  return request;
}

function rankPlaces(records, query, origin, number = "") {
  const terms = query.split(" ");
  const matches = [];
  for (const place of records) {
    if (number && place.title.split(" ", 1)[0] !== number) continue;
    const prefixMatch = (term, index) => place.words.some(word =>
      word === term || (index === terms.length - 1 && !/^\d/.test(term) && word.startsWith(term)));
    if (!terms.every(prefixMatch)) continue;
    matches.push({ place, rank: matchRank(place.title, query), distance: origin.distanceTo(place.point) });
  }
  return matches.sort((a, b) => a.rank - b.rank || a.distance - b.distance).slice(0, 10).map(({ place }) => place);
}

async function findPerthLocations(input, origin, version) {
  const query = normaliseSearch(input.replace(/^(?:unit\s*)?\w+\s*\/\s*(?=\d)/i, ""))
    .replace(/\b(?:western australia|wa|australia)\b/g, " ").replace(/\s+/g, " ").trim();
  if (!query) return [];
  const number = query.match(/^\d+[a-z]?(?= |$)/)?.[0] || "";
  const records = await loadPlaceShard(number ? number[0] : "places", version);
  const matches = rankPlaces(records, query, origin, number);
  const streetQuery = query.slice(number.length).trim();
  if (matches.length || !number || !streetQuery) return matches;

  const streets = (await loadPlaceShard("places", version)).filter(place => place.kind === "Street");
  return rankPlaces(streets, streetQuery, origin);
}
