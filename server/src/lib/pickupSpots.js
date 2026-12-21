// Campus pickup spots from the proposal. Coordinates are approximate and only used
// for display and the stubbed address search; Google Maps replaces them when a key is set.
export const PICKUP_SPOTS = [
  { id: 'bsc',  campus: 'Busch',         label: 'Busch Student Center',        lat: 40.5234, lng: -74.4582 },
  { id: 'hill', campus: 'Busch',         label: 'Hill Center',                 lat: 40.5220, lng: -74.4630 },
  { id: 'clot', campus: 'Busch',         label: 'Busch Commuter Lot',          lat: 40.5190, lng: -74.4650 },
  { id: 'lsc',  campus: 'Livingston',    label: 'Livingston Student Center',   lat: 40.5236, lng: -74.4367 },
  { id: 'quad', campus: 'Livingston',    label: 'The Quads',                   lat: 40.5205, lng: -74.4345 },
  { id: 'roak', campus: 'Cook/Douglass', label: 'Red Oak Lane',                lat: 40.4813, lng: -74.4345 },
  { id: 'biel', campus: 'Cook/Douglass', label: 'Biel Road',                   lat: 40.4850, lng: -74.4370 },
  { id: 'gibb', campus: 'Cook/Douglass', label: 'Gibbons',                     lat: 40.4835, lng: -74.4330 },
  { id: 'casc', campus: 'College Ave',   label: 'College Ave Student Center',  lat: 40.5030, lng: -74.4516 },
  { id: 'yard', campus: 'College Ave',   label: 'The Yard',                    lat: 40.5003, lng: -74.4475 },
  { id: 'nbts', campus: 'Off campus',    label: 'New Brunswick Train Station', lat: 40.4967, lng: -74.4460 },
];

/** Cleans an admin's new pickup spot. Returns { spot } or { errors }. */
export function validateSpot(input = {}) {
  const label = String(input.label ?? '').trim();
  const campus = String(input.campus ?? '').trim();
  const lat = Number(input.lat), lng = Number(input.lng);
  const errors = [];
  if (label.length < 2 || label.length > 60) errors.push('Name must be 2 to 60 characters');
  if (campus.length < 2 || campus.length > 30) errors.push('Campus must be 2 to 30 characters');
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.push('Latitude must be a number from -90 to 90');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.push('Longitude must be a number from -180 to 180');
  return errors.length ? { errors } : { spot: { label, campus, lat, lng } };
}
