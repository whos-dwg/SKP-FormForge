"""Regenerate the built-in braided cord tiles. Procedural and periodic, no photo or download.

One tile is 8 x 8 mm (ui/rope_uv.js TILE): U (image x) runs along the cord, V across it.
The braid is a herringbone: four 2 mm columns of yarns, alternate columns leaning the other way,
five yarns per 8 mm. Every term repeats a whole number of times, so all four edges join.
"""
from pathlib import Path
import numpy as np
from PIL import Image

SIZE=256
ALONG,COLUMNS=5,4
root=Path(__file__).resolve().parents[2]/'extension/autosad_furniture_studio/ui/finishes'
# shade 0 (groove) to 1 (crown of a yarn)
COLOURS={'cord_charcoal':((10,10,10),(50,48,46)),'cord_natural':((136,116,88),(222,205,175))}

def noise(x,y,nx,ny,seed):
    """Smooth periodic value noise on an nx by ny lattice."""
    table=np.random.default_rng(seed).random((ny,nx))-.5
    fx,fy=x*nx,y*ny
    i,j=np.floor(fx).astype(int),np.floor(fy).astype(int)
    a,b=[t*t*(3-2*t) for t in (fx-i,fy-j)]
    at=lambda p,q:table[q%ny,p%nx]
    return (at(i,j)*(1-a)+at(i+1,j)*a)*(1-b)+(at(i,j+1)*(1-a)+at(i+1,j+1)*a)*b

def shade():
    u,v=np.meshgrid((np.arange(SIZE)+.5)/SIZE,(np.arange(SIZE)+.5)/SIZE)
    column=np.floor(v*COLUMNS).astype(int)
    local=v*COLUMNS-column
    lean=np.where(column%2,-1.0,1.0)
    phase=u*ALONG+lean*local*1.1+np.where(column%2,.55,0.0)
    yarn=np.sin(np.pi*(phase%1.0))**.6
    # A yarn dives under its neighbour at the edge of each column.
    tuck=np.sin(np.pi*local)**.35
    fibres=noise((u+lean*v*.45)%1,v,96,128,11)*.22+noise(u,v,SIZE,SIZE,12)*.14
    return np.clip(.08+.84*yarn*(.45+.55*tuck)+fibres,0,1)

def main():
    s=shade()[...,None]
    for name,(low,high) in COLOURS.items():
        image=np.rint(np.array(low)+(np.array(high)-low)*s).astype(np.uint8)
        Image.fromarray(image,'RGB').save(root/(name+'.png'),optimize=True)
        print(name,SIZE,'mean',image.reshape(-1,3).mean(0).round(1).tolist())

if __name__=='__main__':main()
