"""Regenerate the built-in dark grey fabric tile. Procedural and periodic, no photo or download.

One tile is 226 x 226 mm like the other fabrics. A neutral mid-dark grey woven with a faint
upright rib: fine vertical yarns of slightly different shades, broken into short lengths, over a
quiet plain weave. Every term repeats a whole number of times, so all four edges join.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from rope_tiles import noise

SIZE=1024
target=Path(__file__).resolve().parents[2]/'extension/autosad_furniture_studio/ui/finishes/darkgrey.png'
BASE=56.0

def tile():
    u,v=np.meshgrid((np.arange(SIZE)+.5)/SIZE,(np.arange(SIZE)+.5)/SIZE)
    # Yarn columns about 1 mm wide, each a run of shorter and longer tones about 12 mm long.
    yarn=noise(u,v,220,20,31)*16+noise(u,v,110,9,32)*9
    weft=noise(u,v,60,260,33)*5
    grain=noise(u,v,512,512,34)*7
    value=BASE+yarn+weft+grain
    return Image.fromarray(np.clip(value,0,255).astype(np.uint8)[...,None].repeat(3,2),'RGB')

if __name__=='__main__':
    image=tile();image.save(target,optimize=True)
    print(target,np.array(image).mean().round(1),np.array(image).std().round(1))
