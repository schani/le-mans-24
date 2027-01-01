// The race clock is local. Layouts are separate worlds, recognised in the painter
// by their element count, in the menu by TrackPath. Latitude, day of year,
// solar noon, usual hour, elevation and bearing (from +x towards +z) of the
// old light. Align north to that light: the models have no compass.
const races = {
  lemans: [48, 168, 13.5, 11.5, 69.4310982, 45],
  bugatti: [48, 168, 13.5, 11.5, 69.4310982, 45],
  brno: [49.2, 225, 13, 19, 8.542033, -135],
  catalunya: [41.6, 145, 13.8, 7, 6.9544168, 45],
  catalunya_s: [41.6, 145, 13.8, 19.5, 16.8198423, 119.5873387],
  donnington: [52.8, 180, 13.1, 18.5, 21.5737505, -135],
  donnington_s: [52.8, 180, 13.1, 11.5, 54.0198031, 45],
  suzuka: [34.8, 235, 12, 10, 54.0198031, 45],
  suzuka_m: [34.8, 235, 12, 17.5, 13.0543248, 104.4673715],
  suzuka_s: [34.8, 235, 12, 6.5, 14.4723951, -108.7377418]
};
const layouts = { 6160: 'lemans', 1849: 'bugatti', 1983: 'brno', 1621: 'donnington', 1614: 'donnington_s', 2589: 'catalunya', 2141: 'catalunya_s', 1561: 'suzuka', 936: 'suzuka_s', 1000: 'suzuka_m' };
const race = track => races[layouts[track] ?? String(track?.TrackPath ?? track).toLowerCase().split(' ')[0].split('/').pop()] ?? races.lemans;
export const siteOf = race;
export const usual = track => race(track)[3] * 3600;
const rad = Math.PI / 180, { sin, cos, asin, atan2 } = Math, clamp = x => Math.max(0, Math.min(1, x));
const vector = (a, h) => [cos(a) * cos(h), sin(h), sin(a) * cos(h)];
// The menu uses the game's longer June day at Le Mans. During the race
// the painter takes both directions straight from the game there.
function mans(t) {
  const arc = [[0,-134.065],[1.5,-90],[3,-49],[5,-8.14],[5.5,-0.29],[6,6.95],[7.5,26.27],[10,54.02],[11.5,69.43],[13.5,90],[17,124.78],[20,158.43],[21,171.46],[21.5,178.59],[22,186.29],[23,203.95],[24,225.935]];
  let i = 1; while (t > arc[i][0]) i++;
  const [a, h] = arc[i - 1], [b, k] = arc[i];
  return vector(45 * rad, (h + (k - h) * (t - a) / (b - a)) * rad);
}
export function sunOf(track, seconds = usual(track)) {
  const site = race(track), [lat, date, noon, start, high, aim] = site, t = (seconds / 3600 % 24 + 24) % 24;
  const p = lat * rad, d = 23.44 * rad * sin((date - 81) * 2 * Math.PI / 365), at = h => (h - noon) * 15 * rad;
  const height = a => asin(sin(p) * sin(d) + cos(p) * cos(d) * cos(a)), bearing = a => atan2(sin(a), sin(p) * cos(a) - cos(p) * Math.tan(d));
  const a = at(t), b = at(start), north = aim * rad - bearing(b);
  const sun = site === races.lemans ? mans(t) : vector(north + bearing(a), height(a) + (high * rad - height(b)) * (1 + cos(a - b)) / 2);
  // A nearly full moon, a little higher than the antisolar point.
  const moon = site === races.lemans ? vector((47.6 + t * 15 + 4 * sin(t * 15 * rad) ** 2) * rad, (4.4 + 17.4 * cos((t - 5.25) * 15 * rad)) * rad) : vector(atan2(-sun[2], -sun[0]) + 0.13, 0.095 - asin(sun[1]) * 0.9);
  const y = sun[1], warm = clamp(1 - y * 3.5), night = clamp((0.02 - y) / 0.14);
  return { sun, moon, night, usualHeight: sin(high * rad), colour: [1, 0.97 - warm * 0.46, 0.84 - warm * 0.67], morning: sin(a) < 0 };
}
export function called(track, seconds = usual(track)) {
  const { sun, morning } = sunOf(track, seconds), h = asin(sun[1]) / rad, noon = race(track)[2];
  return h < -8 ? 'Night' : h < -1 ? morning ? 'Dawn' : 'Dusk' : h < 3 ? morning ? 'Sunrise' : 'Sunset' : h < 12 ? 'Golden hour' : Math.abs(seconds / 3600 - noon) <= 1.5 ? 'Midday' : morning ? 'Morning' : 'Afternoon';
}
