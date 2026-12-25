"""Maker's photos beside this case's renders: whole chair, then close looks at the cord.

Usage: python -B scripts/product/rope_compare.py [FOLDER]. Needs the renders
final-photo-front, final-photo-angle, final-near-1 and final-near-2 in FOLDER."""
from pathlib import Path
import sys
from PIL import Image,ImageDraw,ImageFont

root=Path(__file__).resolve().parents[2]
folder=Path(sys.argv[1] if len(sys.argv)>1 else root/'outputs/product-7/rope').resolve()
photos=root/'work/p6-main'
CELL=900
font=ImageFont.truetype('C:/Windows/Fonts/msjh.ttc',26)

def cell(path,box,label):
    image=Image.open(path).convert('RGB')
    if box:image=image.crop(box)
    image=image.resize((CELL,CELL),Image.LANCZOS)
    draw=ImageDraw.Draw(image)
    draw.rectangle((0,0,draw.textlength(label,font=font)+24,44),fill=(255,255,255))
    draw.text((12,6),label,font=font,fill=(20,20,20))
    return image

# The same pixel window on the photo and on the render from the solved photo camera.
ARM=(150,230,450,530)
rows=[
 [(photos/'ref-0-front.jpg',None,'照片 正面'),(folder/'final-photo-front.png',None,'渲染 同視角')],
 [(photos/'ref-3-reverse.jpg',None,'照片 斜角'),(folder/'final-photo-angle.png',None,'渲染 同視角')],
 [(photos/'ref-0-front.jpg',(665,760,845,940),'照片放大 座圈纏繩'),(folder/'final-near-1.png',None,'近拍 座圈纏繩 110 mm')],
 [(photos/'ref-3-reverse.jpg',ARM,'照片放大 扶手與側繩'),(folder/'final-photo-angle.png',ARM,'渲染放大 同範圍')],
 [(folder/'final-near-2.png',None,'近拍 扶手纏繩與側繩 150 mm'),(folder/'final-angle.png',None,'渲染 全景')],
]
sheet=Image.new('RGB',(CELL*2+12,(CELL+12)*len(rows)),(255,255,255))
for j,row in enumerate(rows):
    for i,item in enumerate(row):sheet.paste(cell(*item),(i*(CELL+12),j*(CELL+12)))
sheet.save(folder/'compare.png')
print(folder/'compare.png',sheet.size)
