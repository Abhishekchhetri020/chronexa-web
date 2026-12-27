"""Contact sheet: python3 tools/ui/sheet.py OUT.png a.png b.png ..."""
import sys
from PIL import Image, ImageDraw
out, *fs = sys.argv[1:]
W = 960; ims = []
for f in fs:
    i = Image.open(f).convert("RGB"); i = i.resize((W, i.height * W // i.width)); ImageDraw.Draw(i).text((6, 4), f.split("/")[-1], fill="red"); ims.append(i)
c = 2; h = max(i.height for i in ims); r = -(-len(ims) // c)
s = Image.new("RGB", (c * W + 8, r * (h + 8)), "black")
for k, i in enumerate(ims): s.paste(i, ((k % c) * (W + 8), (k // c) * (h + 8)))
s.save(out)
