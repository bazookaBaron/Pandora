"""Pictures of the running sample site (npm run dev:newui), at 360, 768 and 1360 px, light and dark.

    python scripts/newui/shot.py <out folder> /jobs /contacts ...      [--in] signed in   [--port 5199] [--full] whole page
                                 [--w 360,1360] [--themes dark] [--name cart] [--do "click .jb-row; wait 300; fill input=java; press Escape"] [--dev "slow=1500&fail=jobs"]

Prints console errors, failed requests and sideways scroll. Exit code 1 when there are any.
"""
import argparse, json, re, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

p = argparse.ArgumentParser()
p.add_argument('out'); p.add_argument('paths', nargs='+')
p.add_argument('--in', dest='signed', action='store_true'); p.add_argument('--full', action='store_true')
p.add_argument('--port', type=int, default=5199); p.add_argument('--w', default='360,768,1360'); p.add_argument('--themes', default='light,dark')
p.add_argument('--do', default=''); p.add_argument('--name', default=''); p.add_argument('--dev', default='')
a = p.parse_args()
# Git Bash turns /jobs into C:/Program Files/Git/jobs
paths = ['/' + re.sub(r'^[A-Za-z]:/.*?/Git/', '', x).lstrip('/') for x in a.paths]
Path(a.out).mkdir(parents=True, exist_ok=True)
site, api = f'http://localhost:{a.port}', f'http://localhost:{a.port + 1}'
dev = lambda q: urllib.request.urlopen(f'{api}/api/__dev?{q}').read()
if a.dev: dev(a.dev)
user = {'id': '11111111-1111-4111-8111-111111111111', 'aud': 'authenticated', 'role': 'authenticated', 'email': 'asha@example.test', 'app_metadata': {}, 'user_metadata': {'full_name': 'Asha Example'}, 'created_at': '2026-01-05T10:00:00Z'}
session = json.dumps({'access_token': 'e30.e30.sample', 'token_type': 'bearer', 'expires_in': 86400, 'expires_at': int(time.time()) + 86400, 'refresh_token': 'sample', 'user': user})
bad = 0
with sync_playwright() as pw:
    b = pw.chromium.launch()
    for w in map(int, a.w.split(',')):
        for theme in a.themes.split(','):
            c = b.new_context(viewport={'width': w, 'height': 740 if w < 600 else 860}, has_touch=w < 860, is_mobile=w < 600, reduced_motion='reduce', device_scale_factor=1)
            c.add_init_script(f"localStorage.setItem('theme','{theme}');" + (f"localStorage.setItem('sb-localhost-auth-token',{json.dumps(session)});" if a.signed else ''))
            page = c.new_page(); notes = []
            page.on('console', lambda m: notes.append(m.text[:300]) if m.type == 'error' and '/realtime/' not in m.text else None)
            page.on('pageerror', lambda e: notes.append(f'page error: {e}'[:300]))
            page.on('response', lambda r: notes.append(f'{r.status} {r.url}') if r.status >= 400 and 'localhost' in r.url else None)
            for path in paths:
                notes.clear()
                page.goto(site + path); page.wait_for_load_state('networkidle'); page.wait_for_timeout(250)
                for step in filter(None, (s.strip() for s in a.do.split(';'))):
                    kind, _, arg = step.partition(' ')
                    if kind == 'click': page.locator(arg).first.click(timeout=4000)
                    elif kind == 'fill': sel, _, v = arg.rpartition('='); page.locator(sel).first.fill(v)
                    elif kind == 'press': page.keyboard.press(arg)
                    elif kind == 'wait': page.wait_for_timeout(int(arg))
                    elif kind == 'eval': print('   ', page.evaluate(arg))
                    page.wait_for_timeout(200)
                wide = page.evaluate('document.documentElement.scrollWidth - innerWidth')
                name = a.name or re.sub(r'\W+', '-', path).strip('-') or 'home'
                page.screenshot(path=f'{a.out}/{name}-{w}-{theme}.png', full_page=a.full)
                if wide > 0: notes.append(f'sideways scroll: {wide}px')
                bad += len(notes)
                print(f'{name} {w} {theme}:', 'ok' if not notes else '\n   ' + '\n   '.join(dict.fromkeys(notes)))
            c.close()
    b.close()
if a.dev: dev('reset=1')
raise SystemExit(1 if bad else 0)
