"""macOS 以外で使う内蔵アイコン（media/icons/*.svg）を描く。python3 helper/icons.py で作り直す"""
import pathlib

def ln(d,c,w=1.8): return f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round"/>'
def fl(d,c): return f'<path d="{d}" fill="{c}"/>'
# 絵柄は中心 (0,0)、およそ ±6 の範囲
G={
 'text': lambda c: ln('M-5 -4H5M-5 0H5M-5 4H1',c),
 'md':   lambda c: ln('M-6 4V-4L-3 0L0 -4V4M4 -4V3M2 1L4 3.500L6 1',c),
 'code': lambda c: ln('M-3 -4L-6.500 0L-3 4M3 -4L6.500 0L3 4M1 -5L-1 5',c),
 'data': lambda c: ln('M-2.500 -5C-5 -5 -3.500 -1 -6 0C-3.500 1 -5 5 -2.500 5M2.500 -5C5 -5 3.500 -1 6 0C3.500 1 5 5 2.500 5',c),
 'image':lambda c: fl('M-6.500 5L-2 -2L1 2L3 0L6.500 5Z',c)+f'<circle cx="3.500" cy="-3.500" r="1.700" fill="{c}"/>',
 'video':lambda c: fl('M-3.500 -5L5.500 0L-3.500 5Z',c),
 'audio':lambda c: ln('M-2 4V-4L4 -5V3',c)+f'<circle cx="-3.700" cy="4" r="2" fill="{c}"/><circle cx="2.300" cy="3" r="2" fill="{c}"/>',
 'pdf':  lambda c: ln('M-5 5C-1 2 1 -3 0 -5.500C-1.500 -6 -1.500 -2 1 1C3 3 6 3 6 1.500C6 0 0 0 -5 5Z',c,1.5),
 'doc':  lambda c: ln('M-6 -4L-3.500 4L0 -3L3.500 4L6 -4',c),
 'sheet':lambda c: ln('M-5.500 -4.500H5.500V4.500H-5.500ZM-5.500 0H5.500M0 -4.500V4.500',c,1.5),
 'slide':lambda c: ln('M-5 5V0M0 5V-5M5 5V-2',c,2.6),
 'zip':  lambda c: ln('M0 -6V-5M0 -2.500V-1.500',c,2.4)+f'<rect x="-2.300" y="1" width="4.600" height="5" rx="1" fill="{c}"/>',
 'cube': lambda c: ln('M0 -6L5.500 -3V3L0 6L-5.500 3V-3ZM-5.500 -3L0 0L5.500 -3M0 0V6',c,1.5),
 'conf': lambda c: ln('M-6 -3H6M-6 3H6',c,1.6)+f'<circle cx="-2" cy="-3" r="2.200" fill="{c}"/><circle cx="2.500" cy="3" r="2.200" fill="{c}"/>',
}
COLORS = {
    'text': '#7B8794', 'md': '#4C6FBF', 'code': '#2B8A9E', 'data': '#B7791F', 'conf': '#6B7280',
    'image': '#2F9E62', 'video': '#7C4DCC', 'audio': '#D6438A', 'pdf': '#D93A32', 'doc': '#2B66C4',
    'sheet': '#1E8449', 'slide': '#D9661F', 'zip': '#9A7B2F', 'cube': '#0E8F8F',
}
FOLDER = ('<path d="M2.500 8a2 2 0 0 1 2-2h7.500l3 3h12.500a2 2 0 0 1 2 2v3h-27z" fill="#3F86D8"/>'
          '<rect x="2.500" y="11" width="27" height="15.500" rx="2" fill="#6CB0F2"/>')
PAGE='<path d="M6.500 2h13l7 7v19a2 2 0 0 1-2 2h-18a2 2 0 0 1-2-2v-24a2 2 0 0 1 2-2z" transform="translate(.5 0)" fill="#FDFDFE" stroke="#A9B2BD" stroke-width="1"/><path d="M20 2v5a2 2 0 0 0 2 2h5z" fill="#D5DBE2" stroke="#A9B2BD" stroke-width="1" stroke-linejoin="round"/>'

out = pathlib.Path(__file__).resolve().parent.parent / 'media' / 'icons'
out.mkdir(exist_ok=True)
drawings = {'folder': FOLDER, 'file': PAGE}
for kind, color in COLORS.items():
    drawings[kind] = PAGE + f'<g transform="translate(16 19) scale(1.12)">{G[kind](color)}</g>'
for kind, body in drawings.items():
    # 大きさを書かないと、画像として読んだときに小さく描かれてからぼけて広がることがある
    (out / f'{kind}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 32 32">{body}</svg>\n')
