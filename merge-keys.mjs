// Adds this mod's keys.json sections to Herdr's keys.json, never replacing a key already bound.
import { readFileSync, writeFileSync } from "node:fs";

const [source, target] = process.argv.slice(2);
const wanted = JSON.parse(readFileSync(source, "utf8"));
const keys = JSON.parse(readFileSync(target, "utf8"));
let added = 0;
for (const [section, bindings] of Object.entries(wanted)) {
  keys[section] ??= {};
  for (const [keystroke, action] of Object.entries(bindings)) {
    if (keys[section][keystroke] === undefined) { keys[section][keystroke] = action; added++; }
    else if (keys[section][keystroke] !== action) console.warn(`kept ${section} ${keystroke}: ${keys[section][keystroke]}`);
  }
}
if (added > 0) writeFileSync(target, `${JSON.stringify(keys, null, 2)}\n`);
console.log(`keys.json: ${added} key(s) added`);
