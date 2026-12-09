import sys,os,subprocess,time,json
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'/workspace/pip-nb3/work'); os.chdir('/workspace/pip-nb3')
from prompts_pip import J
def run(n):
    a,s,p,refs=J[n]; out=f'raw/{n.replace("/","__")}.jpg'
    if os.path.exists(out): return n,'exists'
    cmd=['nice','-n','19','python3','/workspace/pyramid3d-nb/nbgw.py',out,p,'--aspect',a,'--size',s]
    for r in refs: cmd+=['--ref',r]
    for t in range(3):
        r=subprocess.run(cmd,capture_output=True,text=True)
        line=(r.stdout+r.stderr).strip().replace('\n',' ')[:400]
        open('work/gen.log','a').write(f'{time.strftime("%F %T")} {n} try{t} {line}\n')
        if os.path.exists(out): return n,line[:100]
        if '402' in line: return n,'CREDITS'
        time.sleep(5)
    return n,'FAIL '+line[:100]
names=sys.argv[1:] or list(J)
with ThreadPoolExecutor(3) as ex:
    for n,l in ex.map(run,names): print(n,l,flush=True)
