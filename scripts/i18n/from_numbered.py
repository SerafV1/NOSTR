"""
Turns a numbered translation (one "N<TAB>text" per line, N indexing
scripts/i18n/order.json) into scripts/i18n/<lang>.json.

  python3 scripts/i18n/from_numbered.py es path/to/es.txt
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
lang, path = sys.argv[1], sys.argv[2]
order = json.load(open(os.path.join(HERE, 'order.json')))
table = {}
for n, line in enumerate(open(path, encoding='utf-8'), 1):
    line = line.rstrip('\n')
    if not line.strip():
        continue
    num, _, text = line.partition('\t')
    i = int(num)
    english = order[i]
    # Placeholders must survive translation exactly
    for ph in [p for p in __import__('re').findall(r'\{\w+\}', english)]:
        if ph not in text:
            sys.exit(f'line {n}: {ph} missing in translation of #{i}: {english!r}')
    table[english] = text
missing = [i for i in range(len(order)) if order[i] not in table]
json.dump(table, open(os.path.join(HERE, f'{lang}.json'), 'w'), ensure_ascii=False, indent=0)
print(f'{lang}: {len(table)} lines, missing numbers: {missing[:40]}{"…" if len(missing) > 40 else ""}')
