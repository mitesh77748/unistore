// All-India delivery: every valid Indian PIN code is served, with no PIN database and no outside service.
// India Post numbering: the 1st digit is the region (1-2 north, 3-4 west, 5-6 south, 7-8 east, 9 Army Postal Service),
// the first 2-3 digits are the state/postal circle and the sorting district.
const HUB_PIN = '400001'; // default dispatch point (Mumbai), used when a seller has no pickup PIN

const S2 = {}; // first 2 digits -> state
const S3 = {}; // first 3 digits -> state, where it differs from the 2-digit rule
const set = (map, from, to, name) => { for (let i = from; i <= to; i++) map[i] = name; };
set(S2, 11, 11, 'Delhi'); set(S2, 12, 13, 'Haryana'); set(S2, 14, 16, 'Punjab'); set(S2, 17, 17, 'Himachal Pradesh');
set(S2, 18, 19, 'Jammu & Kashmir'); set(S2, 20, 28, 'Uttar Pradesh'); set(S2, 30, 34, 'Rajasthan'); set(S2, 36, 39, 'Gujarat');
set(S2, 40, 44, 'Maharashtra'); set(S2, 45, 48, 'Madhya Pradesh'); set(S2, 49, 49, 'Chhattisgarh'); set(S2, 50, 50, 'Telangana');
set(S2, 51, 53, 'Andhra Pradesh'); set(S2, 56, 59, 'Karnataka'); set(S2, 60, 64, 'Tamil Nadu'); set(S2, 67, 69, 'Kerala');
set(S2, 70, 74, 'West Bengal'); set(S2, 75, 77, 'Odisha'); set(S2, 78, 78, 'Assam'); set(S2, 80, 85, 'Bihar');
set(S2, 90, 99, 'Army Postal Service');
set(S3, 160, 160, 'Chandigarh'); set(S3, 194, 194, 'Ladakh'); for (const p of [246, 248, 249, 263]) S3[p] = 'Uttarakhand';
set(S3, 403, 403, 'Goa'); set(S3, 605, 605, 'Puducherry'); set(S3, 737, 737, 'Sikkim'); set(S3, 744, 744, 'Andaman & Nicobar Islands');
set(S3, 790, 792, 'Arunachal Pradesh'); set(S3, 793, 794, 'Meghalaya'); set(S3, 795, 795, 'Manipur'); set(S3, 796, 796, 'Mizoram');
set(S3, 797, 798, 'Nagaland'); set(S3, 799, 799, 'Tripura');
for (const p of [814, 815, 816, 822, 825, 826, 827, 828, 829, 831, 832, 833, 834, 835]) S3[p] = 'Jharkhand';

const ZONES = { 1: 'north', 2: 'north', 3: 'west', 4: 'west', 5: 'south', 6: 'south', 7: 'east', 8: 'east', 9: 'aps' };
const NEAR = { north: ['west', 'east'], west: ['north', 'south'], south: ['west', 'east'], east: ['north', 'south'] };
const METRO = new Set(['110', '400', '560', '600', '700', '500', '411', '380', '122', '201']); // Delhi, Mumbai, Bengaluru, Chennai, Kolkata, Hyderabad, Pune, Ahmedabad, Gurugram, Noida
const REMOTE = new Set(['Jammu & Kashmir', 'Ladakh', 'Assam', 'Arunachal Pradesh', 'Meghalaya', 'Manipur', 'Mizoram', 'Nagaland', 'Tripura', 'Sikkim',
  'Andaman & Nicobar Islands', 'Lakshadweep']);

// null when it is not an Indian PIN code (wrong length, starts with 0, or an unused range such as 35xxxx)
function info(pin) {
  pin = String(pin || '').trim();
  if (!/^[1-9]\d{5}$/.test(pin)) return null;
  const state = pin.startsWith('68255') ? 'Lakshadweep' : S3[+pin.slice(0, 3)] || S2[+pin.slice(0, 2)];
  if (!state) return null;
  const aps = pin[0] === '9';
  const islands = state === 'Andaman & Nicobar Islands' || state === 'Lakshadweep';
  return { pin, state, zone: ZONES[pin[0]], metro: METRO.has(pin.slice(0, 3)), remote: REMOTE.has(state), aps, islands, cod: !aps && !islands };
}

// courier days from the seller's pickup PIN to the customer's PIN
function transitDays(fromPin, toPin) {
  const a = info(fromPin) || info(HUB_PIN);
  const b = info(toPin);
  if (!b) return null;
  if (b.aps) return 8; // Army Postal Service
  let d;
  if (a.pin.slice(0, 3) === b.pin.slice(0, 3)) d = 1; // same city / district
  else if (a.state === b.state) d = 2; // same state
  else if ((a.metro && b.metro) || a.zone === b.zone) d = 3; // metro to metro, or same region
  else if ((NEAR[a.zone] || []).includes(b.zone)) d = 4; // neighbouring region
  else d = 5; // across India
  return b.remote ? d + 2 : d; // North-East, J&K, Ladakh, islands
}

module.exports = { HUB_PIN, info, transitDays };
