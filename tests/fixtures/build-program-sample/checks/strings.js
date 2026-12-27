// The sample's strings: every locale has the same keys, counting the lanes' fragments, and every key a module uses.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const locales = ['en', 'es', 'pt'];
const keys = Object.fromEntries(
  locales.map((locale) => [locale, new Set(Object.keys(JSON.parse(readFileSync(`i18n/${locale}.json`, 'utf8'))))]),
);
if (existsSync('i18n/fragments'))
  for (const lane of readdirSync('i18n/fragments'))
    for (const locale of locales) {
      const file = `i18n/fragments/${lane}/${locale}.json`;
      if (existsSync(file))
        for (const key of Object.keys(JSON.parse(readFileSync(file, 'utf8')))) keys[locale].add(key);
    }
let bad = 0;
for (const locale of locales.slice(1))
  for (const key of keys.en) if (!keys[locale].has(key)) (console.error(`${locale} lacks ${key}`), (bad += 1));
for (const name of readdirSync('src'))
  for (const match of readFileSync(`src/${name}`, 'utf8').matchAll(/\bt\('([a-z.]+)'\)/g))
    if (!keys.en.has(match[1])) (console.error(`src/${name} uses ${match[1]}, which en lacks`), (bad += 1));
if (bad > 0) process.exit(1);
console.log('strings: ok');
