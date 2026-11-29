/*
 * Continent of every country in the dataset (used by the "Region" dropdown of Task 3).
 * The World Bank file has no continent column, so this list was made by hand.
 * North America includes Central America and the Caribbean. Turkey and the Caucasus are in Asia; Russia and Cyprus
 * are in Europe.
 */

export const REGIONS = ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"] as const;
export type Region = (typeof REGIONS)[number] | "World";

const LISTS: Record<(typeof REGIONS)[number], string> = {
  Africa:
    "DZA AGO BEN BWA BFA BDI CPV CMR CAF TCD COM COD COG CIV DJI EGY GNQ ERI SWZ ETH GAB GMB GHA GIN GNB KEN LSO LBR " +
    "LBY MDG MWI MLI MRT MUS MAR MOZ NAM NER NGA RWA STP SEN SYC SLE SOM ZAF SSD SDN TZA TGO TUN UGA ZMB ZWE",
  Asia:
    "AFG ARM AZE BHR BGD BTN BRN KHM CHN GEO HKG IND IDN IRN IRQ ISR JPN JOR KAZ PRK KOR KWT KGZ LAO LBN MAC MYS MDV " +
    "MNG MMR NPL OMN PAK PHL QAT SAU SGP LKA SYR TJK THA TLS TUR TKM ARE UZB VNM PSE YEM",
  Europe:
    "ALB AND AUT BLR BEL BIH BGR CHI HRV CYP CZE DNK EST FRO FIN FRA DEU GIB GRC HUN ISL IRL IMN ITA XKX LVA LIE LTU " +
    "LUX MLT MDA MCO MNE NLD MKD NOR POL PRT ROU RUS SMR SRB SVK SVN ESP SWE CHE UKR GBR",
  "North America":
    "ATG ABW BHS BRB BLZ BMU VGB CAN CYM CRI CUB CUW DMA DOM SLV GRL GRD GTM HTI HND JAM MEX NIC PAN PRI KNA LCA MAF " +
    "VCT SXM TTO TCA USA VIR",
  "South America": "ARG BOL BRA CHL COL ECU GUY PRY PER SUR URY VEN",
  Oceania: "ASM AUS FJI PYF GUM KIR MHL FSM NRU NCL NZL MNP PLW PNG WSM SLB TON TUV VUT",
};

/** iso3 -> continent */
export const CONTINENT_OF = new Map<string, string>();
for (const region of REGIONS) for (const iso of LISTS[region].split(" ")) CONTINENT_OF.set(iso, region);

export function inRegion(iso3: string, region: Region): boolean {
  return region === "World" || CONTINENT_OF.get(iso3) === region;
}
