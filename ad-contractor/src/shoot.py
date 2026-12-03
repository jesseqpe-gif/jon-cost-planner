import os,json
from playwright.sync_api import sync_playwright
url='file:///home/claude/jon-cost-planner/contractor/index.html'
S=open('/home/claude/cad/seed.json').read()
with sync_playwright() as p:
    b=p.chromium.launch()
    ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2)
    ctx.add_init_script("localStorage.setItem('contractor.app.access','a3786c252f781f793116fb6895b024e1c49e4861ad7d4a05141f4aa63fcd3a9c');localStorage.setItem('jon.install.dismissed','1');localStorage.setItem('contractor.app.v1',"+json.dumps(S)+")")
    ctx.add_init_script("Date.now=(()=>{const o=Date.now;const off=new Date('2026-12-03T10:00:00').getTime()-o();return ()=>o()+off})();")
    pg=ctx.new_page(); pg.on('pageerror',lambda e:print('ERR',e)); pg.goto(url); pg.wait_for_timeout(1500)
    for tab in ['home','jobs','clients','exps']:
        pg.click(f'[data-tab="{tab}"]'); pg.wait_for_timeout(500); pg.evaluate('scrollTo(0,0)')
        pg.screenshot(path=f'/home/claude/cad/shots/{tab}.png')
    b.close()
