#!/usr/bin/env sh
# Builds media/fonts/material-symbols-rounded.woff2: the Material Symbols Rounded subset with the
# icons the webviews use (ICONS in webview/common.ts), outlined and filled (the FILL axis is kept).
# Needs fonttools (`pip install fonttools brotli`) and the full variable font as the argument, e.g.
# @fontsource-variable/material-symbols-rounded's files/material-symbols-rounded-latin-full-normal.woff2:
#
#   sh scripts/build-icons.sh path/to/material-symbols-rounded-latin-full-normal.woff2
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
source=$1
out="$here/media/fonts/material-symbols-rounded.woff2"
names=$(node -e "
const s = require('fs').readFileSync('$here/webview/common.ts', 'utf8');
const list = s.slice(s.indexOf('export const ICONS = ['), s.indexOf('] as const'));
console.log([...list.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).join(','));
")
# Each name is a ligature: find its glyph (and the filled one) in the font's GSUB table
glyphs=$(python3 - "$source" "$names" <<'PY'
import sys
from fontTools.ttLib import TTFont
font = TTFont(sys.argv[1])
cmap = font.getBestCmap()
order = set(font.getGlyphOrder())
ligatures = {}
for lookup in font['GSUB'].table.LookupList.Lookup:
    for sub in lookup.SubTable:
        table = getattr(sub, 'ExtSubTable', sub)
        for first, items in getattr(table, 'ligatures', {}).items():
            for lig in items:
                ligatures[tuple([first] + list(lig.Component))] = lig.LigGlyph
out = []
for name in sys.argv[2].split(','):
    glyph = ligatures.get(tuple(cmap[ord(c)] for c in name))
    if not glyph:
        sys.exit(f'{name} is not a Material Symbols icon')
    out += [glyph] + ([glyph + '.fill'] if glyph + '.fill' in order else [])
print(','.join(out))
PY
)
pyftsubset "$source" --text="abcdefghijklmnopqrstuvwxyz_0123456789" --glyphs="$glyphs" \
  --no-layout-closure --layout-features='*' --flavor=woff2 --output-file="$out"
echo "$(echo "$names" | tr ',' '\n' | wc -l) icons -> $out"
