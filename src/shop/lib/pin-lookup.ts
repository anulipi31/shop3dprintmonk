/**
 * PIN code → state, offline. Indian PIN codes are allocated by postal circle, so the first
 * digits identify the state (or a small set of states). Used to pre-fill the state at checkout
 * when no live lookup is available, and to sanity-check a live answer. The customer can always
 * change the field. City/district needs the live lookup (src/shop/server/pin-lookup.ts).
 *
 * Longest prefix wins. Sources: India Post postal circle allocation.
 */
const PREFIXES: [string, string][] = [
  ["11", "Delhi"],
  ["12", "Haryana"], ["13", "Haryana"],
  ["14", "Punjab"], ["15", "Punjab"], ["160", "Chandigarh"], ["16", "Punjab"],
  ["17", "Himachal Pradesh"],
  ["18", "Jammu and Kashmir"], ["19", "Jammu and Kashmir"], ["194", "Ladakh"],
  ["20", "Uttar Pradesh"], ["21", "Uttar Pradesh"], ["22", "Uttar Pradesh"], ["23", "Uttar Pradesh"], ["24", "Uttar Pradesh"],
  ["244", "Uttarakhand"], ["246", "Uttarakhand"], ["247", "Uttarakhand"], ["248", "Uttarakhand"], ["249", "Uttarakhand"],
  ["25", "Uttar Pradesh"], ["26", "Uttar Pradesh"], ["262", "Uttarakhand"], ["263", "Uttarakhand"], ["27", "Uttar Pradesh"], ["28", "Uttar Pradesh"],
  ["30", "Rajasthan"], ["31", "Rajasthan"], ["32", "Rajasthan"], ["33", "Rajasthan"], ["34", "Rajasthan"],
  ["36", "Gujarat"], ["37", "Gujarat"], ["38", "Gujarat"], ["39", "Gujarat"],
  ["3962", "Dadra and Nagar Haveli and Daman and Diu"], ["3965", "Dadra and Nagar Haveli and Daman and Diu"], ["36252", "Dadra and Nagar Haveli and Daman and Diu"],
  ["40", "Maharashtra"], ["403", "Goa"], ["41", "Maharashtra"], ["42", "Maharashtra"], ["43", "Maharashtra"], ["44", "Maharashtra"],
  ["45", "Madhya Pradesh"], ["46", "Madhya Pradesh"], ["47", "Madhya Pradesh"], ["48", "Madhya Pradesh"],
  ["49", "Chhattisgarh"],
  ["50", "Telangana"], ["51", "Andhra Pradesh"], ["52", "Andhra Pradesh"], ["53", "Andhra Pradesh"],
  ["56", "Karnataka"], ["57", "Karnataka"], ["58", "Karnataka"], ["59", "Karnataka"],
  ["60", "Tamil Nadu"], ["605", "Puducherry"], ["607402", "Puducherry"], ["609602", "Puducherry"], ["61", "Tamil Nadu"], ["62", "Tamil Nadu"], ["63", "Tamil Nadu"], ["64", "Tamil Nadu"],
  ["67", "Kerala"], ["68", "Kerala"], ["6820", "Lakshadweep"], ["6825", "Lakshadweep"], ["69", "Kerala"], ["673310", "Puducherry"],
  ["70", "West Bengal"], ["71", "West Bengal"], ["72", "West Bengal"], ["73", "West Bengal"], ["737", "Sikkim"], ["74", "West Bengal"], ["744", "Andaman and Nicobar Islands"],
  ["75", "Odisha"], ["76", "Odisha"], ["77", "Odisha"],
  ["78", "Assam"],
  ["790", "Arunachal Pradesh"], ["791", "Arunachal Pradesh"], ["792", "Arunachal Pradesh"],
  ["793", "Meghalaya"], ["794", "Meghalaya"], ["795", "Manipur"], ["796", "Mizoram"], ["797", "Nagaland"], ["798", "Nagaland"], ["799", "Tripura"],
  ["80", "Bihar"], ["81", "Bihar"], ["813", "Jharkhand"], ["814", "Jharkhand"], ["815", "Jharkhand"], ["816", "Jharkhand"],
  ["82", "Jharkhand"], ["83", "Jharkhand"], ["84", "Bihar"], ["85", "Bihar"],
];

const BY_LENGTH = [...PREFIXES].sort((a, b) => b[0].length - a[0].length);

/** The state a PIN code belongs to, or null when the PIN is malformed or the prefix unknown. */
export function stateFromPin(pin: string): string | null {
  const p = pin.trim();
  if (!/^[1-9]\d{5}$/.test(p)) return null;
  return BY_LENGTH.find(([prefix]) => p.startsWith(prefix))?.[1] ?? null;
}

/** Title-case a district/city name from the postal API ("NEW DELHI" → "New Delhi"). */
export function tidyPlace(name: string): string {
  return name
    .replace(/[^\p{L}\p{N} .&()'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .toLowerCase()
    .replace(/(^|[\s(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}
