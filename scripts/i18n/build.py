"""
Builds src/i18n/<lang>.ts from scripts/i18n/<lang>.json.

Each JSON file maps the English text, exactly as written in t() in the
app, to its translation. src/i18n/keys.json lists every text the app asks
for (extracted from the source); a translation whose English is no longer
asked for is dropped, and anything not translated shows in English.

  python3 scripts/i18n/build.py          # build every language
  python3 scripts/i18n/build.py --check  # also list what each is missing
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
keys = json.load(open(os.path.join(ROOT, 'src/i18n/keys.json')))
asked = set(keys)
for name in sorted(os.listdir(HERE)):
    if not name.endswith('.json') or name == 'order.json':
        continue
    lang = name[:-5]
    table = json.load(open(os.path.join(HERE, name)))
    kept = {k: v for k, v in table.items() if k in asked and v and v != k}
    lines = [f'/** {lang} — built from scripts/i18n/{lang}.json; see i18n/index.ts. */',
             'const table: Record<string, string> = {']
    for k in keys:
        if k in kept:
            lines.append(f'  {json.dumps(k, ensure_ascii=False)}: {json.dumps(kept[k], ensure_ascii=False)},')
    lines += ['};', '', 'export default table;', '']
    open(os.path.join(ROOT, f'src/i18n/{lang}.ts'), 'w').write('\n'.join(lines))
    missing = [k for k in keys if k not in kept]
    print(f'{lang}: {len(kept)} translated, {len(missing)} in English')
    if '--check' in sys.argv:
        for k in missing:
            print('   ', k)
