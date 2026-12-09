import numpy as np, os, sys, json
sys.path.insert(0,'/workspace/pyramid3d-nb')
from PIL import Image
from scipy.ndimage import gaussian_filter, sobel
import importlib.util
spec=importlib.util.spec_from_file_location('P','/workspace/pyramid3d-nb/process.py')
src=open('/workspace/pyramid3d-nb/process.py').read().split("if __name__")[0].replace("os.chdir('/workspace/pyramid3d-nb')","").replace("for d in ['tex/1k','tex/512','decals','sky','concept','preview']: os.makedirs(d,exist_ok=True)","")
ns={}; exec(src,ns)
seam_score=ns['seam_score']; make_tile=ns['make_tile']; maps=ns['maps']
os.chdir('/workspace/pip-nb3')
def wrap_seam(a):
    """raw wrap seam: mean abs diff across left/right + top/bottom edges / mean neighbour diff"""
    g=a.mean(2).astype(float)
    e=np.abs(g[:,0]-g[:,-1]).mean()+np.abs(g[0]-g[-1]).mean()
    t=np.abs(np.diff(g,axis=1)).mean()+np.abs(np.diff(g,axis=0)).mean()
    return e/(t+1e-9)
# rough base per texture (shader hint); normal strength multiplier
CFG={'knit_orange':(0.9,1.6),'knit_teal':(0.9,1.6),'denim_blue':(0.85,1.0),'shoe_yellow':(0.45,0.5),'fur_orange':(0.9,0.8),'fur_cream':(0.9,0.8),
'canvas_backpack':(0.85,1.0),'grass_ground':(0.85,1.0),'path_stone':(0.8,1.2),'wood_fence':(0.7,1.0),'stucco_cream':(0.85,0.8),'roof_dome':(0.3,1.2),'tree_bark':(0.85,1.4),'pedestal_clay':(0.6,0.3)}
def feather(a,b):
    # periodic crop via overlap feathering: out[:, i<b] = (1-t)*img[:, W'+i] + t*img[:, i]
    for ax in (1,0):
        a=np.moveaxis(a,ax,1) if ax==0 else a
        W=a.shape[1]; Wp=W-b; t=(np.linspace(0,1,b)**1.0)[None,:,None]
        t=t*t*(3-2*t)
        out=a[:,:Wp].copy(); out[:,:b]=(1-t)*a[:,Wp:Wp+b]+t*a[:,:b]
        a=np.moveaxis(out,1,0) if ax==0 else out
    return a
RAWOK={'path_stone','roof_dome'}
BAND={'canvas_backpack':64,'knit_orange':40,'knit_teal':40,'grass_ground':80,'tree_bark':64,'wood_fence':48,'pedestal_clay':160,'shoe_yellow':128,'fur_cream':96,'fur_orange':96,'denim_blue':96,'stucco_cream':96}
def build(n,mode):
    im=Image.open(f'raw/tex__raw_{n}.jpg').convert('RGB'); s=min(im.size)
    im=im.crop(((im.width-s)//2,(im.height-s)//2,(im.width+s)//2,(im.height+s)//2)).resize((1024,1024),Image.LANCZOS)
    a=np.asarray(im).astype(np.float32)
    ws=wrap_seam(a)
    if mode!='raw' and n not in RAWOK:
        lo=np.stack([gaussian_filter(a[...,c],160,mode='reflect') for c in range(3)],-1)
        a=np.clip(a-0.85*(lo-lo.mean((0,1),keepdims=True)),0,255)
    if mode=='raw': t=a
    else:
        t=feather(a,BAND.get(n,64)); t=np.asarray(Image.fromarray(np.clip(t,0,255).astype(np.uint8)).resize((1024,1024),Image.LANCZOS)).astype(np.float32)
    if n not in RAWOK:
        lo=np.stack([gaussian_filter(t[...,c],110,mode='wrap') for c in range(3)],-1)
        t=np.clip(t-0.9*(lo-lo.mean((0,1),keepdims=True)),0,255)
    return t,ws,wrap_seam(t)
def save(n,t,rb,ns_):
    for s,d in((1024,'tex/1k'),(512,'tex/512')):
        a=np.asarray(Image.fromarray(t.astype(np.uint8)).resize((s,s),Image.LANCZOS)).astype(np.float32)
        nrm,r,ao=maps(a,rb)
        if ns_!=1.0:
            v=(nrm.astype(np.float32)/255*2-1); v[...,:2]*=ns_; v[...,2]=np.sqrt(np.clip(1-(v[...,0]**2+v[...,1]**2),0,1)) if ns_>1 else v[...,2]
            v/=np.linalg.norm(v,axis=2,keepdims=True); nrm=((v*0.5+0.5)*255).astype(np.uint8)
        Image.fromarray(a.astype(np.uint8)).save(f'{d}/{n}_albedo.jpg',quality=85)
        Image.fromarray(nrm).save(f'{d}/{n}_normal.png',optimize=True)
        h=s//2
        Image.fromarray(r).resize((h,h),Image.LANCZOS).save(f'{d}/{n}_roughness.jpg',quality=85)
        Image.fromarray(ao).resize((h,h),Image.LANCZOS).save(f'{d}/{n}_ao.jpg',quality=80)
if __name__=='__main__':
    mode=sys.argv[1]; names=sys.argv[2:] or list(CFG)
    log={}
    for n in names:
        if not os.path.exists(f'raw/tex__raw_{n}.jpg'): continue
        t,b,a=build(n,mode if mode!='auto' else ('raw' if n in RAWOK else 'feather'))
        log[n]=(round(float(b),2),round(float(a),2)); save(n,t,*CFG[n])
        p=np.asarray(Image.fromarray(t.astype(np.uint8)).resize((512,512),Image.LANCZOS))
        Image.fromarray(np.tile(p,(2,2,1))).save(f'preview/{n}_2x2.jpg',quality=82)
    print(json.dumps(log))
