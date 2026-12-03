import os
import sys, os
from playwright.sync_api import sync_playwright
src=os.path.abspath(os.path.join(os.path.dirname(__file__),os.environ.get('AD','ad.html'))); out=sys.argv[1]; times=sys.argv[2] if len(sys.argv)>2 else None
os.makedirs(out,exist_ok=True)
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':int(os.environ.get('W',720)),'height':int(os.environ.get('H',1280))})
    pg.goto('file://'+src); pg.wait_for_timeout(800)
    ts=[float(x) for x in times.split(',')] if times else [i/30 for i in range(int(os.environ.get("NF",640)))]
    for i,t in enumerate(ts):
        pg.evaluate(f'render({t})'); pg.screenshot(path=f'{out}/f{i:04d}.png')
    b.close()
