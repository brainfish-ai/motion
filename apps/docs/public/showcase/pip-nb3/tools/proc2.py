import numpy as np, os
from PIL import Image
from scipy.ndimage import gaussian_filter, binary_erosion
os.chdir('/workspace/pip-nb3')
for d in ['tex/cards','star','backdrops','concept']: os.makedirs(d,exist_ok=True)
def smooth(x,a,b):
    t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def key_magenta(a):
    a=a.astype(np.float32); m=np.minimum(a[...,0],a[...,2])-a[...,1]   # magenta-ness
    alpha=1-smooth(m,50,130)
    solid=(alpha>0.98).astype(np.float32)
    # bleed opaque colour into fringe
    num=np.stack([gaussian_filter(a[...,c]*solid,3) for c in range(3)],-1); den=gaussian_filter(solid,3)[...,None]+1e-4
    bleed=num/den
    f=(alpha<0.98)[...,None]
    rgb=np.where(f,bleed,a)
    return rgb,alpha
def cut_cards(path,cols,rows,prefix,out_size,pad=0.06):
    im=np.asarray(Image.open(path).convert('RGB')); H,W=im.shape[:2]; ch,cw=H//rows,W//cols; outs=[]
    for r in range(rows):
        for c in range(cols):
            cell=im[r*ch:(r+1)*ch,c*cw:(c+1)*cw]; rgb,al=key_magenta(cell)
            ys,xs=np.where(al>0.2); y0,y1,x0,x1=ys.min(),ys.max(),xs.min(),xs.max()
            s=int(max(y1-y0,x1-x0)*(1+2*pad)); cy,cx=(y0+y1)//2,(x0+x1)//2
            canvas=np.zeros((s,s,4),np.float32)
            # paste with padding
            for (yy,xx) in [(0,0)]:
                sy0,sx0=cy-s//2,cx-s//2
                for y in [0]:
                    pass
            rgba=np.dstack([rgb,al*255])
            pad_im=np.pad(rgba,((s,s),(s,s),(0,0)))
            pad_im[...,:3][pad_im[...,3]==0]=0
            crop=pad_im[sy0+s:sy0+2*s,sx0+s:sx0+2*s]
            im2=Image.fromarray(np.clip(crop,0,255).astype(np.uint8),'RGBA').resize((out_size,out_size),Image.LANCZOS)
            n=f'tex/cards/{prefix}_{r*cols+c}.png'; im2.save(n,optimize=True); outs.append(im2)
    return outs
def atlas(ims,cols,rows,size,name):
    A=Image.new('RGBA',(cols*size,rows*size),(0,0,0,0))
    for i,m in enumerate(ims): A.paste(m.resize((size,size),Image.LANCZOS),((i%cols)*size,(i//cols)*size))
    A.save(name,optimize=True)
def additive_rgba(a):
    a=a.astype(np.float32)/255; al=a.max(2); rgb=a/np.maximum(al,1e-3)[...,None]
    return np.dstack([rgb,al])*255
if __name__=='__main__':
    c=cut_cards('raw/tex__raw_leaf_canopy_sheet.jpg',2,2,'leaf_canopy',512); atlas(c,2,2,512,'tex/cards/leaf_canopy_atlas.png')
    f=cut_cards('raw/tex__raw_flower_sheet.jpg',4,2,'flower',352); atlas(f,4,2,256,'tex/cards/flower_atlas.png')
    # star
    s=np.asarray(Image.open('raw/star__raw_star_sprite.jpg').convert('RGB'))
    Image.fromarray(s).save('star/star_emissive.jpg',quality=90)
    Image.fromarray(np.clip(additive_rgba(s),0,255).astype(np.uint8),'RGBA').save('star/star_glow_sprite.png',optimize=True)
    lum=s.astype(np.float32).max(2)/255; body=smooth(lum,0.32,0.5)
    Image.fromarray(np.dstack([s,(body*255).astype(np.uint8)]),'RGBA').save('star/star_body.png',optimize=True)
    sp=np.asarray(Image.open('raw/star__raw_sparkle_sheet.jpg').convert('RGB')); H,W=sp.shape[:2]; ch,cw=H//2,W//4; fr=[]
    for i in range(8):
        cell=sp[(i//4)*ch:(i//4+1)*ch,(i%4)*cw:(i%4+1)*cw]
        m=Image.fromarray(np.clip(additive_rgba(cell),0,255).astype(np.uint8),'RGBA').resize((256,256),Image.LANCZOS)
        m.save(f'star/sparkle_{i}.png',optimize=True); fr.append(m)
    atlas(fr,4,2,256,'star/sparkle_flipbook_4x2.png')
    # backdrops
    g=Image.open('raw/backdrops__raw_garden_pano.jpg').convert('RGB'); g.save('backdrops/garden_sky_hills_16x9.jpg',quality=90)
    top=(g.height-576)//2; g.crop((0,top+30,g.width,top+30+576)).save('backdrops/garden_sky_hills_21x9crop.jpg',quality=90)
    for n in ['peach_blue','mint_rose','butter_lilac']: Image.open(f'raw/backdrops__raw_studio_{n}.jpg').convert('RGB').save(f'backdrops/studio_{n}.jpg',quality=88)
    d=Image.open('raw/backdrops__raw_sky_dome.jpg').convert('RGB').resize((2048,1024),Image.LANCZOS)
    a=np.asarray(d).astype(np.float32); hz=int(0.60*1024); off=hz-512      # shift so horizon sits at the equator
    a=np.pad(a,((0,off),(0,0),(0,0)),mode='reflect')[off:off+1024]
    b=128; t=np.linspace(0,1,b)[None,:,None]; t=t*t*(3-2*t)
    # periodic: feather the right-hand overlap, then resample back to 2048
    ext=np.asarray(d).astype(np.float32); ext=np.pad(ext,((0,off),(0,0),(0,0)),mode='reflect')[off:off+1024]
    w=ext.copy(); core=w[:,:2048-b].copy(); core[:,:b]=(1-t)*w[:,2048-b:]+t*w[:,:b]
    out=np.asarray(Image.fromarray(core.astype(np.uint8)).resize((2048,1024),Image.LANCZOS))
    Image.fromarray(out).save('backdrops/sky_dome_equirect_2k.jpg',quality=90)
