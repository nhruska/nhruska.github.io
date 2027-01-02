/* =====================================================================
 * band-presets.js  -  the built-in band's recipe book
 * ---------------------------------------------------------------------
 * 50 recipes and 5 stations for the band engine (band-score.js turns a
 * recipe into timed chords and notes, band-engine.js plays it). A recipe is
 * data only: no audio, no lyrics, no links. The same recipe + seed always
 * makes the same arrangement, so NEVER change an existing row - a person may
 * have it in a setlist. Add new rows with new slugs.
 *
 * A record id is 'band:' + slug. Tonics are display spellings (Bb, Eb); the
 * score module stores chord tokens canonical-sharp like the rest of the app.
 *
 * Pure data + lookups, no DOM, no storage. Exposes window.BandPresets and is
 * require()-able in Node. music/sw.js CORE must precache this file.
 * ===================================================================== */
(function (root) {
  'use strict';
  var PROGRESSIONS = ['Dorian vamp', 'Minor pocket', 'Major turnaround', 'Three chords', 'One chord', '12-bar blues'];
  var SHAPES = ['AABA', 'ABAB', 'ABAC', 'AABB', 'Blues'];
  var TAKES = ['space', 'reply', 'answer', 'drop', 'drive'];
  // [slug, title, genre, tonic, bpm, progression, shape, take, seed]
  var ROWS = [
    ['signal-alley', 'Signal Alley', 'Jazz funk', 'D', 80, 'Dorian vamp', 'AABA', 'space', 48291],
    ['copper-meter', 'Copper Meter', 'Jazz funk', 'A', 94, 'Minor pocket', 'ABAB', 'reply', 48488],
    ['after-the-toll', 'After the Toll', 'Jazz funk', 'G', 106, 'One chord', 'ABAC', 'drive', 48685],
    ['penn-avenue-cut', 'Penn Avenue Cut', 'Jazz funk', 'C', 89, 'Dorian vamp', 'AABB', 'drop', 48882],
    ['night-ferry', 'Night Ferry', 'Jazz funk', 'F', 97, 'Major turnaround', 'AABA', 'answer', 49079],
    ['table-by-the-window', 'Table by the Window', 'Jazz', 'Eb', 124, 'Major turnaround', 'AABA', 'reply', 49276],
    ['half-past-union', 'Half Past Union', 'Jazz', 'Bb', 148, 'Major turnaround', 'ABAC', 'drive', 49473],
    ['lantern-room', 'Lantern Room', 'Jazz', 'F', 105, 'Minor pocket', 'AABA', 'space', 49670],
    ['third-cup', 'Third Cup', 'Jazz', 'G', 136, '12-bar blues', 'Blues', 'drop', 49867],
    ['under-the-awning', 'Under the Awning', 'Jazz', 'C', 162, 'Dorian vamp', 'AABB', 'answer', 50064],
    ['laurel-run', 'Laurel Run', 'Folk', 'G', 88, 'Three chords', 'ABAB', 'answer', 50261],
    ['orchard-gate', 'Orchard Gate', 'Folk', 'D', 104, 'Three chords', 'AABB', 'drive', 50458],
    ['maple-switch', 'Maple Switch', 'Folk', 'A', 92, 'Minor pocket', 'ABAC', 'space', 50655],
    ['the-old-survey', 'The Old Survey', 'Folk', 'C', 109, 'Three chords', 'AABA', 'reply', 50852],
    ['green-light-delay', 'Green Light Delay', 'Funk', 'E', 107, 'One chord', 'ABAB', 'drive', 51049],
    ['velvet-rope-line', 'Velvet Rope Line', 'Funk', 'A', 98, 'Dorian vamp', 'ABAC', 'drop', 51246],
    ['snapback-radio', 'Snapback Radio', 'Funk', 'D', 114, 'Minor pocket', 'AABB', 'reply', 51443],
    ['short-change-lane', 'Short Change Lane', 'Funk', 'G', 104, '12-bar blues', 'Blues', 'answer', 51640],
    ['inside-pocket', 'Inside Pocket', 'Funk', 'Bb', 91, 'One chord', 'AABA', 'space', 51837],
    ['electric-orchard', 'Electric Orchard', 'Jam', 'E', 111, 'Dorian vamp', 'ABAC', 'drive', 52034],
    ['reservoir-road', 'Reservoir Road', 'Jam', 'D', 96, 'Three chords', 'ABAB', 'space', 52231],
    ['long-way-round', 'Long Way Round', 'Jam', 'A', 118, 'Minor pocket', 'AABA', 'answer', 52428],
    ['three-rivers-bend', 'Three Rivers Bend', 'Jam', 'G', 102, 'Dorian vamp', 'AABB', 'reply', 52625],
    ['underpass-bloom', 'Underpass Bloom', 'Jam', 'B', 90, 'One chord', 'ABAC', 'drop', 52822],
    ['coastal-drift', 'Coastal Drift', 'Groove', 'D', 82, 'Minor pocket', 'ABAB', 'space', 53019],
    ['amber-elevator', 'Amber Elevator', 'Groove', 'F', 76, 'Dorian vamp', 'AABA', 'answer', 53216],
    ['soft-corner', 'Soft Corner', 'Groove', 'Ab', 69, 'Major turnaround', 'ABAC', 'reply', 53413],
    ['late-checkout', 'Late Checkout', 'Groove', 'C', 88, 'One chord', 'AABB', 'drop', 53610],
    ['bay-window-dub', 'Bay Window Dub', 'Reggae', 'A', 72, 'Minor pocket', 'ABAB', 'drop', 53807],
    ['west-pier-echo', 'West Pier Echo', 'Reggae', 'G', 78, 'Three chords', 'AABA', 'space', 54004],
    ['salt-line', 'Salt Line', 'Reggae', 'D', 68, 'Dorian vamp', 'ABAC', 'reply', 54201],
    ['lime-tree-steps', 'Lime Tree Steps', 'Reggae', 'C', 84, 'Three chords', 'AABB', 'answer', 54398],
    ['midnight-exchange', 'Midnight Exchange', 'Smooth jazz', 'Bb', 86, 'Dorian vamp', 'AABA', 'space', 54595],
    ['sunday-morning', 'Sunday Morning', 'Smooth jazz', 'C', 78, 'Major turnaround', 'AABA', 'reply', 54792],
    ['taxi-home', 'Taxi Home', 'Smooth jazz', 'F', 96, 'Major turnaround', 'ABAC', 'answer', 54989],
    ['gold-hour-glass', 'Gold Hour Glass', 'Smooth jazz', 'Eb', 90, 'Minor pocket', 'ABAB', 'drop', 55186],
    ['rain-on-fifth', 'Rain on Fifth', 'Smooth jazz', 'Db', 103, 'Major turnaround', 'AABB', 'drive', 55383],
    ['cedar-balcony', 'Cedar Balcony', 'Bossa nova', 'G', 120, 'Major turnaround', 'AABA', 'space', 55580],
    ['blue-tile-courtyard', 'Blue Tile Courtyard', 'Bossa nova', 'A', 132, 'Minor pocket', 'ABAC', 'answer', 55777],
    ['afternoon-tide', 'Afternoon Tide', 'Bossa nova', 'F', 110, 'Major turnaround', 'ABAB', 'drop', 55974],
    ['window-garden', 'Window Garden', 'Bossa nova', 'C', 144, 'Major turnaround', 'AABB', 'reply', 56171],
    ['appalachian-crossing', 'Appalachian Crossing', 'Bluegrass', 'G', 154, 'Three chords', 'AABB', 'drive', 56368],
    ['short-line-trestle', 'Short Line Trestle', 'Bluegrass', 'D', 138, 'Three chords', 'ABAB', 'answer', 56565],
    ['hickory-county', 'Hickory County', 'Bluegrass', 'A', 166, 'Three chords', 'AABB', 'reply', 56762],
    ['frost-on-the-rail', 'Frost on the Rail', 'Bluegrass', 'C', 126, 'Three chords', 'AABA', 'space', 56959],
    ['high-ridge-turn', 'High Ridge Turn', 'Bluegrass', 'E', 148, 'Three chords', 'ABAC', 'drop', 57156],
    ['after-hours', 'After Hours', 'Blues', 'F', 112, '12-bar blues', 'Blues', 'reply', 57353],
    ['boiler-room-shuffle', 'Boiler Room Shuffle', 'Blues', 'E', 92, '12-bar blues', 'Blues', 'drive', 57550],
    ['tin-roof-sunday', 'Tin Roof Sunday', 'Blues', 'A', 76, '12-bar blues', 'Blues', 'space', 57747],
    ['long-freight-home', 'Long Freight Home', 'Blues', 'D', 102, '12-bar blues', 'Blues', 'drop', 57944]
  ];
  // A station is a genre list plus an inclusive tempo range.
  var STATIONS = [
    { slug: 'late-night', name: 'Late night', genres: ['Smooth jazz', 'Groove', 'Jazz funk'], bpm: [65, 98] },
    { slug: 'front-porch', name: 'Front porch', genres: ['Bluegrass', 'Folk'], bpm: [85, 170] },
    { slug: 'pocket', name: 'Pocket', genres: ['Funk', 'Jazz funk', 'Jam', 'Groove'], bpm: [80, 120] },
    { slug: 'offbeats', name: 'Offbeats', genres: ['Reggae', 'Bossa nova'], bpm: [65, 155] },
    { slug: 'walk-and-swing', name: 'Walk and swing', genres: ['Jazz', 'Blues'], bpm: [70, 168] }
  ];
  var PRESETS = ROWS.map(function (r) {
    return Object.freeze({
      id: 'band:' + r[0], title: r[1], genre: r[2], tonic: r[3], bpm: r[4],
      progression: r[5], shape: r[6], take: r[7], seed: r[8]
    });
  });
  var BY_ID = {};
  PRESETS.forEach(function (p) { BY_ID[p.id] = p; });

  function isBandId(id) { return typeof id === 'string' && /^band:[a-z0-9-]{1,60}$/.test(id); }
  function byId(id) { return isBandId(id) && Object.prototype.hasOwnProperty.call(BY_ID, id) ? BY_ID[id] : null; }
  function station(slug) { return STATIONS.filter(function (s) { return s.slug === slug; })[0] || null; }
  function inStation(p, s) {
    return !!(p && s) && s.genres.indexOf(p.genre) >= 0 && p.bpm >= s.bpm[0] && p.bpm <= s.bpm[1];
  }
  function stationPresets(slug) {
    var s = station(slug);
    return s ? PRESETS.filter(function (p) { return inStation(p, s); }) : [];
  }

  var API = {
    PROGRESSIONS: PROGRESSIONS, SHAPES: SHAPES, TAKES: TAKES,
    PRESETS: PRESETS, STATIONS: STATIONS,
    isBandId: isBandId, byId: byId, station: station, inStation: inStation, stationPresets: stationPresets
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.BandPresets = API;
})(typeof window !== 'undefined' ? window : this);
