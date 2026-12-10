// One line of a customer address, for every screen that shows one. An address outside
// Thailand ends with its country's name (IMPLEMENT 2026-12-10 address_country) — read
// from country_code only, never guessed from the province or postal code.

export interface AddressParts {
  address_line1: string;
  address_line2?: string | null;
  soi?: string | null;
  road?: string | null;
  sub_district: string | null;
  district: string | null;
  province: string | null;
  postal_code: string | null;
  country_code?: string | null;
}

export function formatAddress(a: AddressParts, countryName: (code: string) => string): string {
  const parts = [a.address_line1];
  if (a.address_line2) parts.push(a.address_line2);
  if (a.soi) parts.push(`ซ.${a.soi}`);
  if (a.road) parts.push(`ถ.${a.road}`);
  parts.push([a.sub_district, a.district, a.province].filter(Boolean).join(', ')
    + (a.postal_code ? ` ${a.postal_code}` : ''));
  if (a.country_code && a.country_code !== 'TH') parts.push(countryName(a.country_code));
  return parts.join(', ');
}
