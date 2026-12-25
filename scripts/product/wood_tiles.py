"""Regenerate the built-in black ash tile. Procedural and periodic, no photo or download.

One tile is 780 x 205 mm like birch and walnut: image x runs along the grain. Ash shows open
pores gathered in growth-ring bands; under a black stain they read as fine lighter flecks.
Every term repeats a whole number of times, so all four edges join.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from rope_tiles import noise

# Square like the other wood tiles; a pixel is 0.76 x 0.20 mm.
WIDTH,HEIGHT=1024,1024
target=Path(__file__).resolve().parents[2]/'extension/autosad_furniture_studio/ui/finishes/blackash.png'
# Near black and slightly cool: the maker's stain hides the figure, and room light warms it.
LOW,BASE,HIGH=np.array((21,22,25)),np.array((31,32,36)),np.array((50,52,57))

def tile():
    u,v=np.meshgrid((np.arange(WIDTH)+.5)/WIDTH,(np.arange(HEIGHT)+.5)/HEIGHT)
    # The grain runs almost straight: a board-long drift of about 2 mm, nothing wavier.
    drift=noise(u,v,2,5,21)*.012
    y=(v+drift)%1.0
    ring=np.exp(-(((y*14)%1.0-.3)/.16)**2)
    lines=noise(u,y,3,230,25)*.9+noise(u,y,7,470,26)*.6
    pores=np.clip((noise(u,y,70,420,23)+noise(u,y,140,512,24)*.6-.2)*3.0,0,1)
    value=np.clip(lines+ring*.22-.07+noise(u,v,700,400,27)*.1,-1,1)
    colour=BASE+np.where(value[...,None]<0,(BASE-LOW),(HIGH-BASE))*value[...,None]
    fleck=(pores*(.3+.7*ring))[...,None]
    colour=colour*(1-fleck*.45)+HIGH*fleck*.45
    return Image.fromarray(np.clip(colour,0,255).astype(np.uint8),'RGB')

if __name__=='__main__':
    tile().save(target,optimize=True)
    print(target)
