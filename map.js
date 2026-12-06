"use strict";

const councils = Object.fromEntries([...document.querySelectorAll("[data-council]:not([data-council='all'])")]
  .map(button => [button.dataset.council, {
    name: button.textContent,
    authority: button.dataset.authority || button.textContent,
    files: (button.dataset.files ?? "parking.geojson").split(" ").filter(Boolean),
  }]));
const kinds = { bay: "Individual bay", approx: "Approximate location", carpark: "Car park" };
const streetTypes = { st: "street", rd: "road", ave: "avenue", dr: "drive", tce: "terrace", blvd: "boulevard", hwy: "highway", pde: "parade", pl: "place", ct: "court", ln: "lane", cres: "crescent" };
const closestZoom = 19;
const nearbyLimitMetres = 25000;
const pageSize = 25;
const map = L.map("map", {
  zoomControl: false, scrollWheelZoom: false, bounceAtZoomLimits: false,
  fadeAnimation: false, minZoom: 2, maxZoom: closestZoom,
});
const zoomControl = L.control.zoom({ position: "topright" }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

const mapCanvas = map.getContainer();
let pinchDelta = 0;
let lastWheelPinch = -Infinity;
let gestureStartZoom = null;
function zoomAtPointer(event, target) {
  const zoom = Math.max(map.getMinZoom(), Math.min(closestZoom, target));
  if (zoom !== map.getZoom()) {
    map.setZoomAround(map.mouseEventToContainerPoint(event), zoom, { animate: false });
  }
}

mapCanvas.addEventListener("wheel", event => {
  if (!event.ctrlKey) return;
  event.preventDefault();
  if (gestureStartZoom !== null) return;
  if (event.timeStamp - lastWheelPinch > 180) pinchDelta = 0;
  lastWheelPinch = event.timeStamp;
  const pixelsPerUnit = [1, 16, mapCanvas.clientHeight][event.deltaMode] || 1;
  pinchDelta -= event.deltaY * pixelsPerUnit;
  const steps = Math.trunc(pinchDelta / 48);
  if (!steps) return;
  pinchDelta %= 48;
  zoomAtPointer(event, map.getZoom() + steps);
}, { passive: false });

// Desktop Safari exposes trackpad pinches as gesture events. Leaflet handles touchscreens.
if (window.matchMedia("(pointer: fine)").matches) {
  mapCanvas.addEventListener("gesturestart", event => {
    event.preventDefault();
    gestureStartZoom = map.getZoom();
  });
  mapCanvas.addEventListener("gesturechange", event => {
    if (gestureStartZoom === null) return;
    event.preventDefault();
    zoomAtPointer(event, gestureStartZoom + Math.round(Math.log2(event.scale)));
  });
  document.addEventListener("gestureend", () => { gestureStartZoom = null; });
}

const tileStatus = document.querySelector("#tile-status");
const tileMessage = document.querySelector("#tile-message");
const tileRetry = document.querySelector("#retry-tiles");
const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: closestZoom,
  referrerPolicy: "strict-origin-when-cross-origin",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
});
const tileWait = 6000;
let tileTimeout;
let tileRetried = false;

function hasVisibleStreetTiles() {
  const container = tiles.getContainer();
  if (!container) return false;
  const bounds = mapCanvas.getBoundingClientRect();
  return [...container.querySelectorAll(".leaflet-tile-loaded")].some(tile => {
    const rect = tile.getBoundingClientRect();
    return tile.naturalWidth > 0 && rect.right > bounds.left && rect.left < bounds.right
      && rect.bottom > bounds.top && rect.top < bounds.bottom;
  });
}

function showTileStatus(message, retrying = false) {
  tileMessage.textContent = message;
  tileRetry.disabled = retrying;
  tileStatus.hidden = false;
}

function watchStreetTiles() {
  clearTimeout(tileTimeout);
  tileTimeout = setTimeout(() => {
    if (!mapCanvas.clientWidth || !mapCanvas.clientHeight || hasVisibleStreetTiles()) return;
    if (!tileRetried && navigator.onLine) retryStreetTiles();
    else showTileStatus("Street map unavailable");
  }, tileWait);
}

function retryStreetTiles() {
  clearTimeout(tileTimeout);
  tileRetried = true;
  showTileStatus("Retrying street map…", true);
  // Let the browser cancel the old image requests before asking for the same tiles.
  tiles.remove();
  setTimeout(() => {
    map.invalidateSize({ pan: false });
    tiles.addTo(map);
    watchStreetTiles();
  }, 250);
}

tileRetry.addEventListener("click", retryStreetTiles);
tiles.on("loading", watchStreetTiles);
tiles.on("tileload", () => {
  if (hasVisibleStreetTiles()) {
    tileRetried = false;
    tileStatus.hidden = true;
  }
});
tiles.on("load", () => {
  if (hasVisibleStreetTiles()) {
    clearTimeout(tileTimeout);
    tileStatus.hidden = true;
  } else if (tileRetried) {
    clearTimeout(tileTimeout);
    showTileStatus("Street map unavailable");
  }
});

function syncStreetMapSize() {
  if (!mapCanvas.clientWidth || !mapCanvas.clientHeight) return;
  map.invalidateSize({ pan: false, debounceMoveend: true });
  if (!hasVisibleStreetTiles()) watchStreetTiles();
}

const markerLayer = L.layerGroup().addTo(map);
const polygonLayer = L.layerGroup().addTo(map);
const locationLayer = L.layerGroup().addTo(map);
const destinationLayer = L.layerGroup().addTo(map);
const search = document.querySelector("#search");
const searchForm = search.closest("form");
const searchPanel = document.querySelector("#search-results");
const parkingMatches = document.querySelector("#parking-matches");
const placeMatches = document.querySelector("#place-matches");
const placeStatus = document.querySelector("#place-status");
const destinationResults = document.querySelector("#destination-results");
const destinationTitle = document.querySelector("#destination-title");
const nearbyParking = document.querySelector("#nearby-parking");
const nearbyParkingToggle = document.querySelector("#nearby-parking-toggle");
const nearbyParkingCount = document.querySelector("#nearby-parking-count");
const showAllParkingButton = document.querySelector("#show-all-parking");
const backToSearchButton = document.querySelector("#back-to-search-results");
const results = document.querySelector("#results");
const count = document.querySelector("#result-count");
const buttons = [...document.querySelectorAll("[data-council]")];
const explorer = document.querySelector(".explorer");
const mapTop = document.querySelector(".map-top");
const localArea = document.querySelector("#local-area");
const contribution = document.querySelector("#contribution");
const locateButton = document.querySelector("#locate-map");
const locateStatus = document.querySelector("#location-status");
const legend = document.querySelector("#parking-legend");
const legendToggle = document.querySelector("#legend-toggle");
const resetMap = document.querySelector("#reset-map");
const zoomRail = zoomControl.getContainer();
zoomRail.setAttribute("role", "group");
zoomRail.setAttribute("aria-label", "Map controls");
zoomRail.append(resetMap);
L.DomEvent.disableClickPropagation(resetMap);
const pageControls = document.querySelector("#results-pages");
const previousPage = document.querySelector("#previous-page");
const nextPage = document.querySelector("#next-page");
const pageNumber = document.querySelector("#page-number");
const resultsToggle = document.querySelector("#results-toggle");
const resultsContent = document.querySelector("#results-content");
const overviewZoom = 12;
const sheet = document.querySelector("#location-sheet");
const sheetName = document.querySelector("#location-name");
const sheetKind = document.querySelector("#location-kind");
const sheetSymbol = document.querySelector("#location-symbol");
const sheetNote = document.querySelector("#location-note");
const sheetSources = document.querySelector("#location-sources");
const sheetSource = document.querySelector("#location-source");
const sheetExtraSources = document.querySelector("#location-extra-sources");
const sharedSelection = new URLSearchParams(window.location.search);
const locations = [];
let council = "all";
let matching = [];
let visible = [];
let page = 0;
let selected = null;
let pendingBay = sharedSelection.get("bay");
let returnFocus = null;
let searchTimer;
let placeTimer;
let destination = null;
let nearbyParkingOpen = false;
let places = [];
let placeMessage = "";
let placeRequest = 0;
let showAllParking = false;
let userPoint = null;
let locationRequest = 0;
let autoLocate = true;
let browseView = null;
const imports = setupGeoJSONImport(map, () => {
  locationRequest += 1;
  locateButton.disabled = false;
  showLocateStatus("");
}, viewPadding);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function readSharedDestination(value) {
  const [latitude, longitude, ...label] = (value ?? "").split(",");
  const name = label.join(",").trim();
  if (!latitude?.trim() || !longitude?.trim() || !name || name.length > 300) return null;
  const point = [Number(latitude), Number(longitude)];
  if (!(Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180)) return null;
  return { name, point };
}

function updateSelectionUrl() {
  pendingBay = null;
  const url = new URL(window.location.href);
  if (selected) url.searchParams.set("bay", selected);
  else url.searchParams.delete("bay");
  if (destination) {
    url.searchParams.set("place", [destination.point.lat, destination.point.lng, destination.label].join(","));
  } else {
    url.searchParams.delete("place");
  }
  if (url.href !== window.location.href) history.replaceState(history.state, "", url);
}

function locationDetails(location) {
  const details = [kinds[location.kind]];
  if (location.use) details.push(location.use);
  if (location.bays) details.push(location.bays + (location.bays === 1 ? " bay" : " bays"));
  if (location.reference) details.push(location.reference);
  return details;
}

function viewPadding() {
  const size = map.getSize();
  const panel = mapTop.getBoundingClientRect();
  if (size.x - panel.right >= 220 && panel.bottom > size.y * .55) {
    return { paddingTopLeft: [Math.ceil(panel.right) + 18, 24], paddingBottomRight: [68, 44] };
  }
  const bottom = Math.max(sheet.offsetHeight, legend.offsetHeight) + 44;
  const topInset = Math.min(Math.ceil(panel.bottom) + 15, size.y - 90);
  return {
    paddingTopLeft: [24, Math.max(15, topInset)],
    paddingBottomRight: [68, Math.max(18, Math.min(bottom, size.y - topInset - 55))],
  };
}

function fitLocations(list, maxZoom = 16) {
  if (!list.length) return;
  map.fitBounds(L.latLngBounds(list.map(location => location.point)), {
    ...viewPadding(), maxZoom, animate: false,
  });
}

function focusPoint(point, zoom) {
  const { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom] } = viewPadding();
  const centre = map.project(point, zoom).subtract([(left - right) / 2, (top - bottom) / 2]);
  map.setView(map.unproject(centre, zoom), zoom, { animate: false });
}

function marker(point, kind, label, content) {
  const size = kind === "cluster" ? 36 : 28;
  const icon = L.divIcon({
    className: "marker parking-symbol " + kind,
    html: content || "",
    iconSize: [size, size],
  });
  const pin = L.marker(point, { icon, title: label, riseOnHover: true }).addTo(markerLayer);
  pin.getElement().setAttribute("aria-label", label);
  return pin;
}

function isCouncilOverview() {
  return council === "all" && !search.value.trim() && map.getZoom() <= overviewZoom;
}

function groupsAtZoom() {
  const grouping = new Map();
  const zoom = map.getZoom();
  const viewport = map.getBounds().pad(.15);
  const overview = isCouncilOverview();
  const selectedLocation = selected && locations.find(location => location.id === selected);
  const records = selectedLocation && !matching.includes(selectedLocation) ? [...matching, selectedLocation] : matching;
  for (const location of records) {
    if (!overview && !viewport.contains(location.point)) continue;
    let key = location.id;
    if (zoom < closestZoom && location.id !== selected) {
      if (overview) key = location.council;
      else {
        const pixel = map.project(location.point, zoom);
        key = [Math.floor(pixel.x / 58), Math.floor(pixel.y / 58)].join("/");
      }
    }
    if (!grouping.has(key)) grouping.set(key, []);
    grouping.get(key).push(location);
  }
  return grouping.values();
}

function drawMap() {
  if (browseView) return;
  markerLayer.clearLayers();
  polygonLayer.clearLayers();
  for (const group of groupsAtZoom()) {
    if (group.length > 1) {
      const centre = L.latLngBounds(group.map(location => location.point)).getCenter();
      const councilId = group[0].council;
      if (isCouncilOverview()) {
        marker(centre, "cluster", councils[councilId].name + ", " + group.length + " mapped locations. Show council.", group.length)
          .on("click", () => selectCouncil(councilId));
      } else {
        marker(centre, "cluster", group.length + " mapped locations. Zoom in.", group.length)
          .on("click", () => fitLocations(group, Math.min(closestZoom, map.getZoom() + 2)));
      }
      continue;
    }
    const location = group[0];
    if (location.geometry && map.getZoom() >= 18) {
      L.geoJSON(location.geometry, {
        interactive: false, style: { color: "#174fa5", weight: 2, fillOpacity: .22 },
      }).addTo(polygonLayer);
    }
    const pin = marker(location.point, location.kind, location.name + ", " + (location.use || kinds[location.kind]),
      location.kind === "carpark" ? "P" : "");
    if (location.id === selected) pin.getElement().classList.add("selected");
    pin.on("click", () => showLocation(location, pin.getElement()));
  }
}

function renderLocationSheet(location) {
  sheetName.textContent = location.name;
  sheetSymbol.className = "sheet-symbol parking-symbol " + location.kind;
  sheetSymbol.textContent = location.kind === "carpark" ? "P" : "";
  const area = councils[location.council];
  const metadata = [area.authority];
  if (location.suburb && location.suburb !== area.name) metadata.push(location.suburb);
  metadata.push(...locationDetails(location));
  sheetKind.textContent = metadata.join(" · ");
  sheetNote.textContent = location.note || "";
  sheetNote.hidden = !location.note;
  const [primary, ...extra] = location.sources;
  sheetSource.hidden = !primary;
  sheetSource.textContent = primary?.label || "";
  if (primary?.url) sheetSource.href = primary.url;
  else sheetSource.removeAttribute("href");
  if (sheetSources) {
    sheetSources.hidden = !primary;
    sheetExtraSources.replaceChildren();
    for (const { label, url } of extra) {
      const source = element(url ? "a" : "span", label);
      if (url) source.href = url;
      sheetExtraSources.append(" · ", source);
    }
  }
}

function showLocation(location, mapPin, { focus = true } = {}) {
  const fromList = !mapPin;
  returnFocus = focus ? (mapPin || document.activeElement) : null;
  selected = location.id;
  updateSelectionUrl();
  setResultsOpen(false);
  syncSearchVisibility();

  renderLocationSheet(location);
  sheet.hidden = false;
  if (fromList) {
    focusPoint(location.point, location.kind === "bay" ? closestZoom : 17);
  } else {
    const { left, top, width, height } = mapPin.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    if (!hit?.closest("#map")) focusPoint(location.point, map.getZoom());
  }
  drawMap();
  results.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
  results.querySelector('[data-location="' + CSS.escape(location.id) + '"]')?.setAttribute("aria-current", "true");
  if (focus) sheetName.focus({ preventScroll: true });
}

function closeLocation(restoreFocus = false) {
  const previous = selected;
  const selectedMarker = document.querySelector(".marker.selected");
  selected = null;
  sheet.hidden = true;
  selectedMarker?.classList.remove("selected");
  results.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
  if (previous) {
    updateSelectionUrl();
    renderSearchResults();
  }
  if (restoreFocus) {
    const replacement = previous && [...document.querySelectorAll('[data-location="' + CSS.escape(previous) + '"]')]
      .find(button => button.getClientRects().length);
    const markerReplacement = returnFocus?.classList.contains("marker") ? selectedMarker : null;
    const target = [returnFocus, markerReplacement, replacement].find(button => button?.isConnected && button.getClientRects().length)
      || (searchPanel && !searchPanel.hidden ? search : resultsToggle);
    target.focus();
  }
  returnFocus = null;
}

function normaliseSearch(value) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/)
    .map(word => Object.prototype.hasOwnProperty.call(streetTypes, word) ? streetTypes[word] : word).join(" ");
}

function matchRank(name, query) {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return 3;
}

function filterLocations({ refit = true } = {}) {
  const query = normaliseSearch(search.value);
  const terms = query ? query.split(" ") : [];
  const eligible = locations.filter(location => council === "all" || location.council === council);
  if (destination) {
    matching = eligible.map(location => ({
      location, distance: destination.point.distanceTo(location.point),
    })).filter(({ distance }) => distance <= nearbyLimitMetres)
      .sort((a, b) => a.distance - b.distance).slice(0, 10).map(({ location }) => location);
  } else {
    matching = eligible.filter(location => {
      if (!terms.length) return true;
      const haystack = normaliseSearch([location.name, location.suburb, location.reference, location.note, councils[location.council].name].join(" "));
      return terms.every(term => haystack.includes(term));
    });
  }
  if (browseView) return;
  if (refit) closeLocation();
  renderSearchResults();
  if (!refit) {
    refreshMap();
    return;
  }
  if (terms.length && !matching.length) setResultsOpen(true);
  showLocateStatus("");
  if (destination) fitDestination();
  else fitLocations(matching);
  refreshMap();
}

function refreshMap() {
  if (browseView) return;
  drawMap();
  const bounds = map.getBounds();
  const origin = userPoint && bounds.contains(userPoint) ? userPoint : map.getCenter();
  visible = matching.filter(location => bounds.contains(location.point))
    .map(location => ({ location, distance: origin.distanceTo(location.point) }))
    .sort((a, b) => a.distance - b.distance)
    .map(entry => entry.location);
  page = 0;
  renderResults();
}

function renderResults() {
  count.textContent = visible.length + (visible.length === 1 ? " location" : " locations");
  const pages = Math.ceil(visible.length / pageSize);
  pageControls.hidden = pages < 2;
  pageNumber.textContent = (page + 1) + " / " + pages;
  previousPage.disabled = page === 0;
  nextPage.disabled = page + 1 >= pages;
  results.replaceChildren();

  if (!visible.length) {
    const message = element("li", matching.length
      ? "No locations in this view."
      : "No matching locations. Try another search or council.", "empty");
    if (matching.length) {
      const fit = element("button", "Show results on map", "secondary-button");
      fit.type = "button";
      fit.addEventListener("click", () => fitLocations(matching));
      message.append(fit);
    }
    results.append(message);
  }
  for (const location of visible.slice(page * pageSize, (page + 1) * pageSize)) {
    results.append(parkingResult(location));
  }
  results.scrollTop = 0;
}

function resultRow(title, context, key, action, distance) {
  const row = element("li");
  const button = element("button", "", "result");
  button.classList.toggle("has-distance", Boolean(distance));
  button.type = "button";
  const details = element("span");
  details.append(element("strong", title), element("small", context));
  const accessory = element("span", distance || "›", distance ? "search-distance" : "chevron");
  if (!distance) accessory.setAttribute("aria-hidden", "true");
  key.setAttribute("aria-hidden", "true");
  button.append(key, details, accessory);
  button.addEventListener("click", action);
  row.append(button);
  return row;
}

function parkingResult(location, distance) {
  const metadata = [location.suburb || councils[location.council].name, ...locationDetails(location)];
  const key = element("i", location.kind === "carpark" ? "P" : "", "key parking-symbol " + location.kind);
  const row = resultRow(location.name, metadata.join(" · "), key, () => showLocation(location), distance);
  row.firstChild.dataset.location = location.id;
  if (location.id === selected) row.firstChild.setAttribute("aria-current", "true");
  return row;
}

function syncSearchVisibility() {
  if (!searchPanel) return;
  const active = Boolean(search.value.trim() || destination);
  searchPanel.hidden = !active || Boolean(browseView || selected || showAllParking);
  document.querySelector("#browse-results").hidden = Boolean(browseView) || (active && !showAllParking);
  backToSearchButton.hidden = !showAllParking;
}

function renderSearchResults() {
  syncSearchVisibility();
  if (!searchPanel || searchPanel.hidden) return;
  parkingMatches.parentElement.hidden = Boolean(destination);
  placeMatches.closest("section").hidden = Boolean(destination);
  destinationResults.hidden = !destination;
  if (destination) {
    destinationTitle.textContent = destination.label;
    nearbyParkingCount.textContent = matching.length + (matching.length === 1 ? " location" : " locations");
    syncNearbyParkingVisibility();
    const rows = matching.map(location => {
      const metres = destination.point.distanceTo(location.point);
      const distance = metres < 1000 ? Math.round(metres) + " m" : (metres / 1000).toFixed(1) + " km";
      return parkingResult(location, distance);
    });
    replaceSearchRows(nearbyParking, rows.length ? rows : [element("li", "No matching parking within 25 km.", "search-status")]);
    return;
  }
  const query = normaliseSearch(search.value);
  const centre = map.getCenter();
  const rows = matching.map(location => ({
    location, rank: matchRank(normaliseSearch(location.name), query), distance: centre.distanceTo(location.point),
  })).sort((a, b) => a.rank - b.rank || a.distance - b.distance).slice(0, 3)
    .map(({ location }) => parkingResult(location));
  replaceSearchRows(parkingMatches, rows.length ? rows : [element("li", "No parking names match.", "search-status")]);
  showAllParkingButton.hidden = matching.length <= 3;
}

function replaceSearchRows(list, rows) {
  const active = document.activeElement;
  const hasFocus = list.contains(active);
  const focusKey = active?.dataset.location || active?.dataset.place;
  list.replaceChildren(...rows);
  if (!hasFocus) return;
  const buttons = [...list.querySelectorAll("button")];
  const next = buttons.find(button => (button.dataset.location || button.dataset.place) === focusKey) || buttons[0] || search;
  next.focus({ preventScroll: true });
}

function renderPlaces() {
  placeStatus.classList.toggle("is-announcement", Boolean(places.length) && !placeMessage);
  placeStatus.textContent = placeMessage || (places.length === 1 ? "1 location found." : places.length ? places.length + " locations found." : "");
  replaceSearchRows(placeMatches, places.map(place => {
    const context = [place.kind, place.suburb !== place.name ? place.suburb : "", place.postcode].filter(Boolean).join(" · ");
    const row = resultRow(place.name, context, element("i", "", "key place-symbol"), () => selectDestination(place));
    row.firstChild.dataset.place = [place.name, ...place.point].join(":");
    return row;
  }));
}

function fitDestination() {
  const points = [destination.point];
  if (matching.length) points.push(matching[0].point);
  map.fitBounds(L.latLngBounds(points), { ...viewPadding(), maxZoom: matching.length ? 17 : 15, animate: false });
}

function syncNearbyParkingVisibility() {
  nearbyParking.hidden = mobileSearchLayout.matches && !nearbyParkingOpen;
  nearbyParkingToggle.setAttribute("aria-expanded", String(!nearbyParking.hidden));
}

function selectDestination(place, { restore = false } = {}) {
  cancelPlaceLookup();
  locationRequest += 1;
  locateButton.disabled = false;
  const label = [place.name, place.suburb !== place.name ? place.suburb : ""].filter(Boolean).join(", ");
  destination = { point: L.latLng(place.point), label };
  nearbyParkingOpen = false;
  const tooltip = element("span", label);
  L.circleMarker(destination.point, { radius: 10, color: "#174fa5", weight: 3, fillColor: "#fff", fillOpacity: 1 })
    .bindTooltip(tooltip).addTo(destinationLayer);
  search.value = label;
  searchPanel.scrollTop = 0;
  filterLocations();
  if (!restore) {
    updateSelectionUrl();
    destinationTitle.focus({ preventScroll: true });
  }
}

function cancelPlaceLookup() {
  clearTimeout(placeTimer);
  placeRequest += 1;
}

function resetPlaceSearch({ keepSuggestions = false } = {}) {
  cancelPlaceLookup();
  const hadSelection = destination || pendingBay;
  destination = null;
  if (hadSelection) updateSelectionUrl();
  if (!keepSuggestions || normaliseSearch(search.value).length < 2) {
    places = [];
    placeMessage = "";
    renderPlaces();
  }
  showAllParking = false;
  destinationLayer.clearLayers();
}

async function lookupPlaces(typed) {
  if (!searchPanel || normaliseSearch(typed).length < 2) return;
  const request = placeRequest;
  if (!places.length && !placeMessage) {
    placeMessage = "Finding locations…";
    renderPlaces();
  }
  try {
    const matches = await findPerthLocations(typed, map.getCenter(), mapCanvas.dataset.version);
    if (request !== placeRequest) return;
    places = matches;
    placeMessage = places.length ? "" : "No Perth locations match. Try adding the suburb or checking the street number.";
  } catch {
    if (request !== placeRequest) return;
    places = [];
    placeMessage = "Location search couldn’t load. Press Enter to retry.";
  }
  renderPlaces();
}

function submitSearch(event) {
  event.preventDefault();
  if (destination) return;
  clearTimeout(searchTimer);
  closeContribution();
  resetPlaceSearch({ keepSuggestions: true });
  filterLocations();
  lookupPlaces(search.value.trim());
}

function schedulePlaceLookup() {
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => lookupPlaces(search.value.trim()), 180);
}

async function loadCouncilLocations(area, file) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  let collection;
  try {
    const version = mapCanvas.dataset.version;
    const query = version ? "?v=" + encodeURIComponent(version) : "";
    const path = "sources/" + encodeURIComponent(area) + "/" + encodeURIComponent(file) + query;
    const response = await fetch(path, { signal: controller.signal });
    if (!response.ok) throw new Error("Could not load " + area + " parking data.");
    collection = await response.json();
  } finally {
    clearTimeout(timeout);
  }
  if (collection.type !== "FeatureCollection" || !Array.isArray(collection.features)) {
    throw new Error("Expected a GeoJSON FeatureCollection in " + area + ".");
  }
  const ids = new Set();
  return collection.features.map(({ id, geometry, properties }) => {
    const { marker_coordinates, source_url, source_name, ...details } = properties;
    const isPoint = geometry.type === "Point";
    const coords = isPoint ? geometry.coordinates : marker_coordinates;
    const [longitude, latitude] = coords || [];
    if (typeof id !== "string" || !id.startsWith(area + "-") || ids.has(id)
        || details.council !== area || !Object.prototype.hasOwnProperty.call(kinds, details.kind) || typeof details.name !== "string"
        || !Number.isFinite(longitude) || Math.abs(longitude) > 180
        || !Number.isFinite(latitude) || Math.abs(latitude) > 90
        || (!isPoint && !["Polygon", "MultiPolygon"].includes(geometry.type))) {
      throw new Error("Invalid parking location in " + area + ".");
    }
    ids.add(id);
    const osm = file === "parking.osm.geojson";
    const url = typeof source_url === "string" && /^https:\/\//i.test(source_url) ? source_url : "";
    const osmObject = /^https:\/\/(?:www\.)?openstreetmap\.org\/(?:node|way|relation)\/\d+\/?$/i.test(url);
    const sourceName = osm || osmObject
      ? "OpenStreetMap"
      : typeof source_name === "string" ? source_name.trim() : "";
    const sourceLink = osm && !osmObject ? "" : url;
    const sources = sourceLink || sourceName ? [{ label: sourceName || "View source", url: sourceLink }] : [];
    return { ...details, id: osm ? "osm:" + id : id, point: [latitude, longitude], geometry: isPoint ? null : geometry, sources };
  });
}

function combineLocations(provided, osm) {
  if (!provided.length || !osm.length) return provided.concat(osm);
  const indexBays = records => {
    const bays = new Map();
    for (const location of records) {
      if (location.kind !== "bay") continue;
      const key = location.point.join(",");
      bays.set(key, bays.has(key) ? null : location);
    }
    return bays;
  };
  const providedBays = indexBays(provided);
  const osmBays = indexBays(osm);
  const additional = osm.filter(location => {
    const key = location.point.join(",");
    const existing = providedBays.get(key);
    if (!existing || osmBays.get(key) !== location) return true;
    existing.osmId = location.id;
    for (const source of location.sources) {
      if (!existing.sources.some(current => current.url === source.url && (source.url || current.label === source.label))) {
        existing.sources.push(source);
      }
    }
    return false;
  });
  return provided.concat(additional);
}

async function loadLocations() {
  const areas = Object.keys(councils);
  const loaded = new Map();
  const outcomes = await Promise.all(areas.map(async area => {
    const files = councils[area].files;
    const records = new Map();
    const results = await Promise.allSettled(files.map(async file => {
      records.set(file, await loadCouncilLocations(area, file));
      const combined = combineLocations(records.get("parking.geojson") || [], records.get("parking.osm.geojson") || []);
      loaded.set(area, combined);
      locations.length = 0;
      for (const key of areas) {
        for (const location of loaded.get(key) || []) locations.push(location);
      }
      const current = selected && combined.find(location => location.osmId && (location.id === selected || location.osmId === selected));
      if (current) {
        selected = current.id;
        renderLocationSheet(current);
      }
      filterLocations({ refit: false });
    }));
    return files.length && results.every(result => result.status === "fulfilled");
  }));
  const unavailable = areas.filter((_, index) => !outcomes[index]).map(area => councils[area].name);
  const status = document.querySelector("#data-status");
  if (unavailable.length && status) {
    status.textContent = "Couldn’t load all parking data for " + unavailable.join(", ") + ". Try reloading.";
    status.hidden = false;
  }
  filterLocations({ refit: !selected && (autoLocate || council !== "all" || search.value.trim() !== "") });
  if (pendingBay) {
    const linked = locations.find(location => location.id === pendingBay || location.osmId === pendingBay);
    pendingBay = null;
    if (linked) showLocation(linked, null, { focus: false });
    else showLocateStatus("Couldn’t open the parking location in this link.");
  }
  const permission = await navigator.permissions?.query({ name: "geolocation" }).catch(() => null);
  if (autoLocate && permission?.state === "granted") useLocation(true);
}

function showLocateStatus(text) {
  locateStatus.textContent = text;
  locateStatus.hidden = !text;
}

function useLocation(onLoad = false) {
  if (!navigator.geolocation || !window.isSecureContext) {
    if (!onLoad) showLocateStatus("Device location requires a secure browser connection. You can still move the map.");
    return;
  }
  const request = ++locationRequest;
  locateButton.disabled = true;
  if (!onLoad) showLocateStatus("Finding your location…");
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    if (!browseView) await parkingData;
    if (request !== locationRequest) return;
    locateButton.disabled = false;
    if (onLoad && !autoLocate) return;
    userPoint = L.latLng(coords.latitude, coords.longitude);
    locationLayer.clearLayers();
    L.circleMarker(userPoint, {
      radius: 7, color: "#fff", weight: 3, fillColor: "#08796d", fillOpacity: 1,
    }).bindTooltip("Your location").addTo(locationLayer);

    if (browseView) {
      focusPoint(userPoint, 15);
      showLocateStatus("");
      return;
    }
    let nearest = null;
    let distance = nearbyLimitMetres;
    for (const location of matching) {
      const metres = userPoint.distanceTo(location.point);
      if (metres <= distance) {
        nearest = location;
        distance = metres;
      }
    }
    if (nearest) {
      map.fitBounds(L.latLngBounds([userPoint, nearest.point]), {
        ...viewPadding(), maxZoom: 16, animate: false,
      });
      showLocateStatus("");
    } else {
      focusPoint(userPoint, 13);
      showLocateStatus("No matching parking records within 25 km.");
    }
  }, error => {
    if (request !== locationRequest) return;
    locateButton.disabled = false;
    if (!onLoad) showLocateStatus(error.code === 1
      ? "Location access is off. You can still move the map."
      : "Couldn’t get your location. Try again or move the map.");
  }, { timeout: 8000, maximumAge: 120000 });
}

function setResultsOpen(open) {
  resultsContent.hidden = !open;
  resultsToggle.setAttribute("aria-expanded", String(open));
}

function closeContribution() {
  if (!browseView) return;
  const { center, zoom } = browseView;
  browseView = null;
  locationRequest += 1;
  locateButton.disabled = false;
  showLocateStatus("");
  imports.clear();
  setContributionVisibility(false);
  map.setView(center, zoom, { animate: false });
  refreshMap();
}

function toggleContribution() {
  if (browseView) {
    closeContribution();
    localArea.focus();
    return;
  }
  if (pendingBay) updateSelectionUrl();
  clearTimeout(searchTimer);
  browseView = { center: map.getCenter(), zoom: map.getZoom() };
  closeLocation();
  markerLayer.clearLayers();
  polygonLayer.clearLayers();
  setContributionVisibility(true);
  document.querySelector("#contribution-title").focus({ preventScroll: true });
  useLocation();
}

function setContributionVisibility(active) {
  for (const id of ["browse-results", "parking-legend"]) {
    document.getElementById(id).hidden = active;
  }
  contribution.hidden = !active;
  resetMap.hidden = active;
  localArea.setAttribute("aria-expanded", String(active));
  if (active) map.removeLayer(destinationLayer);
  else destinationLayer.addTo(map);
  renderSearchResults();
}

function selectCouncil(value) {
  if (pendingBay) updateSelectionUrl();
  clearTimeout(searchTimer);
  closeContribution();
  council = value;
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.council === council));
  buttons.find(button => button.dataset.council === council)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  filterLocations();
}

for (const button of buttons) {
  button.addEventListener("click", () => selectCouncil(button.dataset.council));
}
const mobileSearchLayout = window.matchMedia("(max-width: 760px)");
const desktopSearchPlaceholder = search.placeholder;
function updateSearchPlaceholder({ matches }) {
  search.placeholder = matches ? "Address, suburb or place" : desktopSearchPlaceholder;
}
updateSearchPlaceholder(mobileSearchLayout);
mobileSearchLayout.addEventListener("change", updateSearchPlaceholder);
mobileSearchLayout.addEventListener("change", syncNearbyParkingVisibility);
nearbyParkingToggle.addEventListener("click", () => {
  nearbyParkingOpen = !nearbyParkingOpen;
  syncNearbyParkingVisibility();
});

search.addEventListener("input", event => {
  clearTimeout(searchTimer);
  closeContribution();
  resetPlaceSearch({ keepSuggestions: true });
  closeLocation();
  filterLocations({ refit: false });
  searchTimer = setTimeout(filterLocations, 180);
  if (!event.isComposing) schedulePlaceLookup();
});
search.addEventListener("compositionend", schedulePlaceLookup);
searchForm?.addEventListener("submit", submitSearch);
showAllParkingButton?.addEventListener("click", () => {
  showAllParking = true;
  setResultsOpen(true);
  filterLocations();
  resultsToggle.focus();
});
backToSearchButton?.addEventListener("click", () => {
  showAllParking = false;
  renderSearchResults();
  search.focus();
});
search.addEventListener("keydown", event => {
  if (event.key === "Enter" && !searchForm) {
    setResultsOpen(true);
    submitSearch(event);
  }
  if (event.key === "ArrowDown" && searchPanel && !searchPanel.hidden) {
    event.preventDefault();
    searchPanel.querySelector("button.result")?.focus();
  }
});
document.querySelector("#clear-destination")?.addEventListener("click", () => {
  resetPlaceSearch();
  search.value = "";
  filterLocations();
  search.focus();
});
resetMap.addEventListener("click", () => destination ? fitDestination() : fitLocations(matching));
localArea.addEventListener("click", toggleContribution);
contribution.addEventListener("keydown", event => {
  if (event.key === "Escape") toggleContribution();
});
resultsToggle.addEventListener("click", () => {
  if (resultsContent.hidden) closeLocation();
  setResultsOpen(resultsContent.hidden);
});
function setLegendMinimized(minimized) {
  legend.classList.toggle("is-minimized", minimized);
  const label = minimized ? "Expand marker key" : "Collapse marker key";
  legendToggle.setAttribute("aria-expanded", String(!minimized));
  legendToggle.setAttribute("aria-label", label);
  legendToggle.title = label;
}

legendToggle.addEventListener("click", () => setLegendMinimized(!legend.classList.contains("is-minimized")));
function collapseMobileLegend() {
  if (mobileSearchLayout.matches && !legend.classList.contains("is-minimized")) setLegendMinimized(true);
}
setLegendMinimized(mobileSearchLayout.matches);
mobileSearchLayout.addEventListener("change", event => setLegendMinimized(event.matches));
for (const event of ["pointerdown", "focusin", "input", "scroll", "wheel"]) {
  mapTop.addEventListener(event, collapseMobileLegend, { capture: true, passive: true });
}
for (const event of ["touchmove", "wheel"]) {
  mapCanvas.addEventListener(event, collapseMobileLegend, { capture: true, passive: true });
}
map.on("dragstart zoomstart", collapseMobileLegend);
locateButton.addEventListener("click", () => {
  if (pendingBay) updateSelectionUrl();
  if (destination) {
    resetPlaceSearch();
    search.value = "";
    filterLocations({ refit: false });
  }
  useLocation();
});
previousPage.addEventListener("click", () => {
  page -= 1;
  renderResults();
  if (previousPage.disabled) nextPage.focus();
});
nextPage.addEventListener("click", () => {
  page += 1;
  renderResults();
  if (nextPage.disabled) previousPage.focus();
});
sheet.querySelector("button").addEventListener("click", () => closeLocation(true));
sheet.addEventListener("keydown", event => {
  if (event.key === "Escape") closeLocation(true);
});
map.setView([-31.994, 115.804], 11);
const controlsObserver = new ResizeObserver(() => {
  const panel = mapTop.getBoundingClientRect();
  const top = explorer.clientWidth - panel.right >= 68 ? panel.top : panel.bottom + 3;
  explorer.style.setProperty("--zoom-top", Math.ceil(top) + "px");
  const key = legend.getBoundingClientRect();
  const zoom = zoomRail.getBoundingClientRect();
  explorer.classList.toggle("legend-overlaps-controls", mobileSearchLayout.matches
    && key.height > 0 && zoom.top < key.bottom && zoom.bottom > key.top);
});
controlsObserver.observe(explorer);
controlsObserver.observe(mapTop);
controlsObserver.observe(legend);
controlsObserver.observe(zoomRail);
map.on("moveend", refreshMap);
map.on("dragstart", () => showLocateStatus(""));
for (const event of ["pointerdown", "keydown"]) {
  document.addEventListener(event, () => { autoLocate = false; }, { once: true, capture: true });
}
const linkedDestination = readSharedDestination(sharedSelection.get("place"));
if (pendingBay || linkedDestination) autoLocate = false;
if (linkedDestination) selectDestination(linkedDestination, { restore: true });
tiles.addTo(map);
new ResizeObserver(syncStreetMapSize).observe(mapCanvas);
window.addEventListener("pageshow", event => {
  if (event.persisted) syncStreetMapSize();
});
const parkingData = loadLocations();
