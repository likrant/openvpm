/** Display mappings only: canonical stored values and AI output remain unchanged. */
const speciesAliases: Record<string, string> = {
  dog: "canine", canine: "canine", cat: "feline", feline: "feline",
  bird: "avian", avian: "avian", horse: "equine", equine: "equine",
  cow: "bovine", bovine: "bovine", sheep: "ovine", ovine: "ovine",
  goat: "caprine", caprine: "caprine", pig: "porcine", porcine: "porcine",
  rabbit: "rabbit", reptile: "reptile", poultry: "poultry", camelid: "camelid", other: "other",
};
export function displaySpeciesKey(value: string): string | null {
  const key = value.trim().toLowerCase();
  return Object.hasOwn(speciesAliases, key) ? speciesAliases[key]! : null;
}

export type DisplaySexKey = "displayMale" | "displayFemale" | "displayNeuteredMale" | "displaySpayedFemale";
export function displaySexKey(value: string): DisplaySexKey | null {
  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const keys: Record<string, DisplaySexKey> = {
    male: "displayMale", female: "displayFemale", male_neutered: "displayNeuteredMale", female_spayed: "displaySpayedFemale",
    neutered_male: "displayNeuteredMale", spayed_female: "displaySpayedFemale",
  };
  return Object.hasOwn(keys, normalized) ? keys[normalized]! : null;
}

export type MissingField = "name" | "firstName" | "lastName" | "phone" | "email" | "address" | "city" | "species" | "breed" | "sex" | "age" | "dob" | "color" | "microchip";
export type MissingEntity = "client" | "patient";
export function missingFieldParts(value: string): { entity: MissingEntity; field: MissingField } | null {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const prefixes: [string, MissingEntity][] = [["owner", "client"], ["client", "client"], ["patient", "patient"], ["pet", "patient"]];
  const fields: Record<string, MissingField> = {
    name: "name", fullname: "name", firstname: "firstName", lastname: "lastName", surname: "lastName", phone: "phone", phonenumber: "phone", email: "email", address: "address", city: "city", species: "species", breed: "breed", sex: "sex", gender: "sex", age: "age", dob: "dob", dateofbirth: "dob", color: "color", colour: "color", microchip: "microchip", microchipnumber: "microchip",
  };
  for (const [prefix, entity] of prefixes) {
    if (!normalized.startsWith(prefix)) continue;
    const fieldKey = normalized.slice(prefix.length);
    if (Object.hasOwn(fields, fieldKey)) return { entity, field: fields[fieldKey]! };
  }
  return null;
}
