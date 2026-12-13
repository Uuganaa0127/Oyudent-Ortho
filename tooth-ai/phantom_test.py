"""Compare automatic masks to core.js's analytic phantom, never to patient data.
Run with the bundled Python and Node on PATH. No data files are written.
"""
import json
from pathlib import Path
import subprocess
import sys
import time
import numpy as np
from scipy.optimize import linear_sum_assignment
sys.path.insert(0,str(Path(__file__).resolve().parent))
from correction import correct
from engine import predict, torch

def sample():
    script = """
const C=require('./core'),D=require('./dental'),A=require('./tooth-ai');
const v=C.demo(),g=D.dentalGeometry(v,[0,1,2],[1,1,1]),arch=g.detect(1280);
const {dims,step,start,data}=A.crop(v,g,D.dentalPath(arch.points,.3),arch.bite);
const teeth=[...C.teeth(false),...C.teeth(true)];
process.stdout.write(JSON.stringify({dims,step,start,teeth,bite:arch.bite,origin:v.origin})+'\\n');
process.stdout.write(Buffer.from(data.buffer));
"""
    blob = subprocess.check_output(["node","-e",script],cwd=Path(__file__).resolve().parents[1]/"cbct-jaw-studio")
    header,raw = blob.split(b"\n",1)
    spec = json.loads(header)
    return spec,np.frombuffer(raw,np.float32).reshape(spec["dims"][::-1])


def phantom(spec, shape):
    # Analytic geometry of the 28 known teeth in core.js. Evaluate in
    # millimetres on the returned grid, independent of model numbering.
    ref = np.zeros(shape,np.uint8)
    x,y,z = [np.linspace(s+o,s+o+(d-1)*h,n) for s,o,d,h,n in
             zip(spec['start'],spec['origin'],spec['dims'],spec['step'],shape[::-1])]
    for i,tooth in enumerate(spec["teeth"]):
        xx,yy,zz = [np.flatnonzero(np.abs(axis-tooth[k])<radius) for axis,k,radius in
                    [(x,'x',8),(y,'y',8),(z,'z',19)]]
        height = (z[zz,None,None]-tooth['z'])*(1 if i<14 else -1)
        dx,dy = x[xx]-tooth['x'],y[yy,None]-tooth['y']
        c,s = np.cos(tooth['angle']),np.sin(tooth['angle'])
        u = (dx*c+dy*s)/tooth['rx']
        v = (dy*c-dx*s)/tooth['ry']
        groove = .65*np.exp(-12*u*u)+.5*np.exp(-14*v*v) if tooth['ry']>3.7 else 0
        crown = u**4+v**4+((height-groove)/tooth['rz'])**4 < 1
        radius = .79-.035*np.maximum(0,height)
        root = (u/radius)**2+((v-height*.021)/radius)**2+((height-5)/12)**4 < 1
        loc = np.ix_(zz,yy,xx)
        ref[loc] = np.where(crown | ((height>1)&root),i+1,ref[loc])
    return ref,np.abs(z)>6


def dice(ref, test):
    tab = np.bincount((ref.astype(np.int32)*256+test).ravel(),minlength=29*256).reshape(29,256)
    return 2*tab[1:,1:] / np.maximum(1,tab.sum(axis=0)[None,1:]+tab.sum(axis=1)[1:,None])


def compare(spec, test, report):
    ref,deep = phantom(spec,test.shape)
    whole = dice(ref,test)
    roots = dice(ref[deep],test[deep])
    row,col = linear_sum_assignment(-whole)
    ids = [e["label"] for e in report["entries"]] if report else list(range(1,33))
    truth = list(range(7,0,-1))+list(range(9,16))+list(range(31,24,-1))+list(range(17,24))
    hits = sum(int(whole[i,j]>0 and j<len(ids) and ids[j]==truth[i]) for i,j in zip(row,col))
    print("Whole mean Dice %.3f | deep mean Dice %.3f | matched numbers %d/28" %
          (whole[row,col].mean(),roots[row,col].mean(),hits),flush=True)


if __name__=="__main__":
    spec,volume = sample()
    spacing = spec["step"][::-1]
    for method in ("original","quick","full"):
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        start = time.monotonic()
        if method=="original":
            test = predict(volume,spacing)
            report = None
        else:
            test,report = correct(volume,spacing,spec["bite"]-spec["start"][2],lambda *args:None,mirrored=method=="full")
        print(method,round(time.monotonic()-start,1),"seconds",flush=True)
        compare(spec,test,report)
