"""Stack the maker's photos beside renders of the finished cushions, same viewpoints."""
# Usage: cushion_compare.py [--case DIR]
import argparse
from pathlib import Path
from PIL import Image
root=Path(__file__).resolve().parents[2]
ap=argparse.ArgumentParser();ap.add_argument('--case',default=str(root/'outputs/product-7/cushion'));case=Path(ap.parse_args().case)
pairs=[('ref-3-reverse','final-photo-angle'),('ref-0-front','final-photo-front'),('ref-1-right','final-side'),('ref-2-back','final-rear')]
S=700
sheet=Image.new('RGB',(2*S,len(pairs)*S),'white')
for row,(photo,render) in enumerate(pairs):
    for col,path in enumerate((root/'work/p6-main'/(photo+'.jpg'),case/(render+'.png'))):
        im=Image.open(path).convert('RGB');im.thumbnail((S,S),Image.LANCZOS)
        sheet.paste(im,(col*S+(S-im.width)//2,row*S+(S-im.height)//2))
sheet.save(case/'compare.png');print(case/'compare.png')
