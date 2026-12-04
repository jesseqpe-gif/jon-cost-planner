# Checks every frame: visible elements must sit fully inside the 720x1280 frame, and visible text/cards must not overlap.
import os
from playwright.sync_api import sync_playwright
src=os.path.abspath(os.path.join(os.path.dirname(__file__),os.environ.get('AD','ad.html')))
JS='''(t)=>{render(t);const out=[];const vis=e=>{let n=e;while(n&&n!==document.body){if(+getComputedStyle(n).opacity<0.05)return false;n=n.parentElement}return true};
const els=[...document.querySelectorAll('.s .t,.s .k,.s .card,.s .pill,.s .phone,.s .tag,.s .feat,.s .big,.s .foot,.s .old,.s .inv')].filter(vis);
const R=els.map(e=>{const r=e.getBoundingClientRect();return {id:(e.id||e.className)+':'+e.textContent.trim().slice(0,18),x:r.left,y:r.top,r:r.right,b:r.bottom,ph:e.classList.contains('phone')}});
for(const a of R){if(a.x<-1||a.y<-1||a.r>innerWidth+1||a.b>innerHeight+1)out.push('OUT '+a.id)}
for(let i=0;i<R.length;i++)for(let j=i+1;j<R.length;j++){const a=R[i],b=R[j];if(a.ph||b.ph)continue;const ox=Math.min(a.r,b.r)-Math.max(a.x,b.x),oy=Math.min(a.b,b.b)-Math.max(a.y,b.y);if(ox>4&&oy>4)out.push('OVERLAP '+a.id+' / '+b.id)}
return out}'''
issues={}
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':int(os.environ.get('W',720)),'height':int(os.environ.get('H',1280))}); pg.goto('file://'+src); pg.wait_for_timeout(500)
    for i in range(0,int(os.environ.get("NF",640)),3):
        for x in pg.evaluate(JS,i/30): issues.setdefault(x,[]).append(round(i/30,1))
    b.close()
for k,v in issues.items(): print(k,'at',v[0],'-',v[-1],'s')
print('frames checked:',len(range(0,int(os.environ.get("NF",640)),3)),'issues:',len(issues))
