"""One row per chair, one view each: maker's photo, generated model as it was, delivered model, V-Ray."""
from pathlib import Path
import json
from PIL import Image,ImageDraw,ImageFont
root=Path(__file__).resolve().parents[2];final=root/'outputs/product-7/final';S=700
font=ImageFont.truetype('C:/Windows/Fonts/msjh.ttc',28)
rows=[('Calicut','angle'),('Morton','reverse')]
heads=['原廠照片','原始生成（分件色，同相機）','最終成品（同相機）','最終成品 V-Ray（同相機）']
sheet=Image.new('RGB',(4*S,len(rows)*S+50),'white');draw=ImageDraw.Draw(sheet)
for c,text in enumerate(heads):draw.text((c*S+14,8),text,font=font,fill=(20,20,20))
for r,(case,view) in enumerate(rows):
    folder=final/case
    photo=root/json.loads((folder/'cameras.json').read_text('utf8'))['photos'][view]
    cells=[photo,folder/f'original-photo-{view}.png',folder/f'final-photo-{view}.png',final/'vray'/case/'vray.png']
    for c,p in enumerate(cells):
        sheet.paste(Image.open(p).convert('RGB').resize((S,S),Image.LANCZOS),(c*S,r*S+50))
    draw.rectangle((0,r*S+50,draw.textlength(case,font=font)+24,r*S+92),fill='white')
    draw.text((12,r*S+54),case,font=font,fill=(20,20,20))
sheet.save(root/'outputs/product-7/overview.png')
