"""Lists every text the app passes to t(), tn() or tx(), into src/i18n/keys.json.

  python3 scripts/i18n/extract.py src/i18n/keys.json
"""
import re, json, glob, sys
files = glob.glob('src/**/*.ts', recursive=True) + glob.glob('src/**/*.tsx', recursive=True)
files = [f for f in files if '/i18n/' not in f]
LIT = r"""("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')"""
call = re.compile(r'\b(t|tn|tx)\(\s*' + LIT + r'(?:\s*,\s*' + LIT + r')?')
def unq(x):
    if x[0] == '"': return json.loads(x)
    return json.loads('"' + x[1:-1].replace("\\'", "'").replace('"', '\\"') + '"')
keys = []
seen = set()
for f in sorted(files):
    s = open(f).read()
    for m in call.finditer(s):
        ks = [unq(m.group(2))]
        if m.group(1) == 'tn' and m.group(3): ks.append(unq(m.group(3)))
        for k in ks:
            if k not in seen:
                seen.add(k); keys.append(k)
extra = open('src/i18n/extraKeys.ts').read()
for k in re.findall(r"'([^']+)'", extra.split('EXTRA_KEYS')[1]):
    if k not in seen: seen.add(k); keys.append(k)
json.dump(keys, open(sys.argv[1], 'w'), ensure_ascii=False, indent=0)
print(len(keys))
