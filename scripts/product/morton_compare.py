"""Four photo views beside renders from the same solved cameras: photo | delivered model | outline overlay."""
import json,sys
from pathlib import Path
from PIL import Image,ImageDraw
root=Path(__file__).resolve().parents[2]
case=Path(sys.argv[1] if len(sys.argv)>1 else root/'outputs/product-7/morton')
photos=json.loads((case/'cameras.json').read_text(encoding='utf8'))['photos']
views=['front','reverse','side','back'];S=600
sheet=Image.new('RGB',(S*3,S*len(views)),'white');draw=ImageDraw.Draw(sheet)
for r,k in enumerate(views):
    tiles=[root/photos[k],case/f'final-photo-{k}.png',case/f'overlay-final-{k}.png']
    for c,p in enumerate(tiles):
        sheet.paste(Image.open(p).convert('RGB').resize((S,S),Image.LANCZOS),(c*S,r*S))
    draw.text((8,8+r*S),k,fill=(0,0,0))
sheet.save(case/'compare.png')
