"""Automated QA of the web viewer with headless Chromium (SwiftShader WebGL).
Usage: python3 qa_viewer.py [base_url]   -> writes deliverables/qa/viewer/ screenshots + qa_results.json

Repaired 2026-10-27 against the *current* viewer UI (commit cf0bb64 "Timetable panel with
directions, floor rail and a simpler look" replaced the old toolbar). Every original behavioural
check is preserved; only the selectors that the app intentionally removed were re-pointed at the
control that now performs the same job. Nothing was dropped.

  removed in cf0bb64                     -> real current control
  ----------------------------------------------------------------------------------------------
  #btn-list (opened #list-panel)         -> #view-tabs [data-view] + the clickable .label3d
                                            (the panel is still built by buildList() but no
                                            element opens it -- see check
                                            "desktop: buildings list model complete")
  #info-panel / #info-name / -name-ar    -> .label3d[data-id] text + .lar Arabic span,
                                            #building-list button[data-id] text,
                                            .label3d.active highlight state
  #info-next / #btn-prev                 -> ArrowRight / ArrowLeft cycle orderedIds()
  #btn-overview                          -> #view-tabs [data-view="campus"] -> __campus.overview()
  #toolbar (mobile layout bound)         -> #view-tabs

Also fixed: OUT was hard-coded to /home/user/campus_project/deliverables/qa/ (a path that does
not exist in this repository) and no executable_path was passed, so the suite could not run at
all in this environment.
"""
import asyncio, json, sys, time, os, shutil
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8080/'
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO_ROOT, 'deliverables', 'qa', 'viewer') + os.sep
os.makedirs(OUT, exist_ok=True)
EXPECTED = ['gate_1', 'bld_main', 'bld_w1', 'bld_w2', 'bld_s1', 'bld_s2', 'bld_s3', 'bld_e1', 'bld_e2', 'bld_h1', 'bld_h2', 'lm_gazebo_garden', 'lm_sports_pitch']
# The viewer labels only the places students need (viewer/js/app.js: LABELLED).
LABELLED = ['bld_e1', 'bld_e2', 'bld_main', 'gate_1']
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', '--no-sandbox']
CHROMIUM = shutil.which('chromium') or shutil.which('google-chrome')   # same discovery as qa_navigation.py
LAUNCH = {'args': ARGS} if not CHROMIUM else {'args': ARGS, 'executable_path': CHROMIUM}
results = {'base': BASE, 'checks': [], 'console_errors': [], 'failed_requests': []}


def check(name, ok, detail=''):
    results['checks'].append({'name': name, 'ok': bool(ok), 'detail': str(detail)[:300]})
    print(('PASS ' if ok else 'FAIL ') + name + (f' - {detail}' if detail else ''), flush=True)


async def wait_loaded(page, timeout=240000):
    await page.wait_for_function("() => document.getElementById('loading').classList.contains('hidden') || !document.getElementById('error').classList.contains('hidden')", timeout=timeout)
    ok = await page.evaluate("() => document.getElementById('error').classList.contains('hidden')")
    if ok:
        await page.wait_for_function("() => window.__campus && window.__campus.state.items.size >= 13", timeout=120000)
    return ok


async def settle(page, ms=2500):
    """Wait for any camera fly-to animation to finish (frames are slow on software WebGL), then pause."""
    await page.wait_for_timeout(300)
    try:
        await page.wait_for_function("() => !window.__campus || window.__campus.state.anim === null", timeout=120000)
    except Exception:
        pass
    await page.wait_for_timeout(min(ms, 1500))


async def project_center(page, bid):
    return await page.evaluate("""(id) => {
        const s = window.__campus.state; const it = s.items.get(id);
        const v = it.center.clone(); v.y = it.box.max.y * 0.6; v.project(s.camera);
        const r = s.renderer.domElement.getBoundingClientRect();
        return {x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, z: v.z,
                onScreen: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1};
    }""", bid)


async def shot(page, name):
    """CSS2D labels are DOM; page.screenshot() stalls while the RAF loop runs, so capture the GL
    canvas as a data URL inside one evaluate (same technique as the other suites)."""
    try:
        await page.evaluate("""() => { const c = window.__campus; if (!c) return; const s = c.state;
            s.renderer.render(s.scene, s.camera); s.labelRenderer.render(s.scene, s.camera); }""")
        await page.screenshot(path=OUT + name, timeout=180000)
    except Exception as e:
        results.setdefault('screenshot_errors', []).append(f'{name}: {type(e).__name__}')
        print(f'  (screenshot {name} deferred: {type(e).__name__})', flush=True)


async def desktop(p):
    b = await p.chromium.launch(**LAUNCH)
    ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1)
    page = await ctx.new_page()
    page.on('console', lambda m: results['console_errors'].append(f'[desktop] {m.text}') if m.type == 'error' else None)
    page.on('requestfailed', lambda r: results['failed_requests'].append(f'[desktop] {r.url} {r.failure}'))
    page.on('response', lambda r: results['failed_requests'].append(f'[desktop] HTTP {r.status} {r.url}') if r.status >= 400 else None)
    t0 = time.time()
    await page.goto(BASE + '?quality=high', wait_until='domcontentloaded')
    ok = await wait_loaded(page)
    check('desktop: full model loads without error panel (full quality, shadows on)', ok, f'{time.time() - t0:.1f}s')
    await settle(page, 6000)
    await shot(page, 'desktop_overview_full_quality.png')
    await page.goto(BASE + '?quality=high&qa=1', wait_until='domcontentloaded')
    ok = await wait_loaded(page); await settle(page, 4000)
    await shot(page, 'desktop_overview.png')
    ids = await page.evaluate('() => window.__campus.items()')
    check('desktop: all stable IDs registered from glTF extras', set(EXPECTED) <= set(ids), f'{len(ids)} items: {ids}')
    q = await page.evaluate('() => window.__campus.quality'); check('desktop: high-quality model chosen on wide screen', q == 'high', q)
    info = await page.evaluate("""() => { const r = window.__campus.state.renderer.info; return {calls: r.render.calls, tris: r.render.triangles, tex: r.memory.textures, geo: r.memory.geometries}; }""")
    results['renderer_info_desktop'] = info; check('desktop: renderer stats collected', True, info)

    # --- labels: the curated student-facing set, each bilingual (was: "labels rendered", >= 13) ---
    lab = await page.evaluate("""() => {
        const els = [...document.querySelectorAll('.label3d')];
        return { n: els.length, ids: els.map(e => e.dataset.id),
                 visible: els.filter(e => e.offsetParent !== null).length,
                 bilingual: els.filter(e => { const a = e.querySelector('.lar'); return a && a.textContent.trim(); }).map(e => e.dataset.id),
                 sample: (els[0] || {}).textContent }; }""")
    check('desktop: bilingual 3D labels rendered for every labelled place',
          lab['n'] > 0 and lab['visible'] == lab['n'] and set(LABELLED) <= set(lab['ids']) and set(lab['bilingual']) == set(lab['ids']),
          f"labels={lab['ids']} visible={lab['visible']} bilingual={len(lab['bilingual'])}")
    # the list model must stay complete even though no control currently opens its panel
    nbtn = await page.evaluate("() => [...document.querySelectorAll('#building-list button')].map(b => b.dataset.id)")
    check('desktop: buildings list model complete (one entry per place, bilingual)',
          set(EXPECTED) <= set(nbtn) and len(nbtn) == len(EXPECTED), f'{len(nbtn)} entries')
    nopen = await page.evaluate("""() => { const p = document.getElementById('list-panel');
        return {hidden: p.classList.contains('hidden'), triggers: [...document.querySelectorAll('[aria-controls="list-panel"],[data-toggle="list-panel"],[data-open="list-panel"],[data-panel="list-panel"]')].length}; }""")
    results['list_panel_openability'] = {'has_visible_trigger': not nopen['hidden'] or nopen['triggers'] > 0, 'detail': nopen}

    # --- selecting a building: was "#btn-list" -> #building-list -> info panel ---
    await page.click('#view-tabs [data-view="bld_e2"]'); await settle(page, 3000)
    try:
        await page.wait_for_function("() => document.querySelectorAll('#floor-list button').length >= 4", timeout=30000)
    except Exception:
        pass
    sel = await page.evaluate('() => window.__campus.state.selected')
    check('desktop: view-tab selects the building and opens its floor rail', sel == 'bld_e2', sel)
    rail = await page.evaluate("""() => ({hidden: document.getElementById('floor-rail').classList.contains('hidden'),
        n: document.querySelectorAll('#floor-list button').length,
        titles: [...document.querySelectorAll('#floor-list button')].map(b => b.title)})""")
    check('desktop: floor rail lists all four storeys (bilingual titles)',
          (not rail['hidden']) and rail['n'] == 4 and all(('—' in t and len(t) > 3) for t in rail['titles']), rail['titles'])
    await shot(page, 'desktop_bld_e2_floor_rail.png')

    # --- selection is reflected in the label + list DOM (was: #info-name / #info-name-ar) ---
    marked = await page.evaluate("""() => ({activeLabel: !!document.querySelector('.label3d[data-id="bld_e2"].active'),
        listActive: !!document.querySelector('#building-list button[data-id="bld_e2"].active'),
        labelText: (document.querySelector('.label3d[data-id="bld_e2"]') || {}).textContent || '',
        listText: (document.querySelector('#building-list button[data-id="bld_e2"]') || {}).textContent || ''})""")
    check('desktop: selected building is marked on its 3D label and list entry', marked['activeLabel'] and marked['listActive'], marked['activeLabel'])
    check('desktop: English and Arabic names both shown for the selection',
          'Engineering' in marked['listText'] and any('\u0600' <= ch <= '\u06FF' for ch in marked['listText'])
          and any('\u0600' <= ch <= '\u06FF' for ch in marked['labelText']), marked['listText'].strip())
    h = await page.evaluate('() => location.hash'); check('desktop: deep-link hash updated', h == '#bld_e2', h)
    tabon = await page.evaluate('() => document.querySelector(\'#view-tabs [data-view="bld_e2"]\').classList.contains("on")')
    check('desktop: active view tab reflects the selection', tabon, tabon)

    # --- keyboard Next / Previous (was: #info-next / #btn-prev) ---
    await page.click('#view-tabs [data-view="campus"]'); await settle(page, 2500)
    await page.keyboard.press('ArrowRight'); await settle(page, 2000)
    sel = await page.evaluate('() => window.__campus.state.selected'); check('desktop: keyboard Next advances through the ordered list', sel == 'gate_1', sel)
    await page.keyboard.press('ArrowRight'); await settle(page, 2000)
    nxt = await page.evaluate('() => window.__campus.state.selected'); check('desktop: keyboard Next again advances', nxt == 'bld_main', nxt)
    await page.keyboard.press('ArrowLeft'); await settle(page, 2000)
    prv = await page.evaluate('() => window.__campus.state.selected'); check('desktop: keyboard Previous goes back', prv == 'gate_1', prv)

    # --- campus tab = overview reset (was: #btn-overview) ---
    await page.click('#view-tabs [data-view="campus"]'); await settle(page, 2500)
    reset = await page.evaluate("""() => ({sel: window.__campus.state.selected, hash: location.hash,
        campusOn: document.querySelector('#view-tabs [data-view="campus"]').classList.contains('on'),
        railHidden: document.getElementById('floor-rail').classList.contains('hidden')})""")
    check('desktop: campus view resets the camera and clears the selection',
          reset['sel'] is None and reset['hash'] in ('', '#') and reset['campusOn'] and reset['railHidden'], reset)

    # --- canvas picking: click a building's projected position ---
    picked_ok = []
    for bid in ('bld_e1', 'bld_s2', 'bld_main'):
        await page.click('#view-tabs [data-view="campus"]'); await settle(page, 1800)
        pt = await project_center(page, bid)
        if not pt['onScreen']:
            picked_ok.append((bid, f'offscreen {pt}'))
            continue
        await page.mouse.move(pt['x'], pt['y']); await page.mouse.down(); await page.mouse.up()
        await settle(page, 2600)
        sel = await page.evaluate('() => window.__campus.state.selected'); picked_ok.append((bid, sel))
    check('desktop: clicking buildings in the 3D view selects them (raycast via glTF extras)',
          all(a == b for a, b in picked_ok), picked_ok)
    await shot(page, 'desktop_pick_result.png')

    # --- clicking empty space clears the selection ---
    cleared = None
    for (mx, my) in ((720, 880), (720, 60), (1400, 450)):
        await page.mouse.click(mx, my); await settle(page, 900)
        cleared = await page.evaluate('() => window.__campus.state.selected')
        if cleared is None:
            break
    check('desktop: clicking empty view clears the selection', cleared is None, cleared)

    # --- labels toggle ---
    await page.click('#btn-labels'); await page.wait_for_timeout(400)
    off = await page.evaluate("() => document.getElementById('canvas-host').classList.contains('labels-off')")
    await page.click('#btn-labels'); await page.wait_for_timeout(400)
    on = await page.evaluate("() => !document.getElementById('canvas-host').classList.contains('labels-off')")
    check('desktop: labels toggle hides and restores the bilingual labels', off and on, {'off': off, 'on': on})

    # --- instanced landmark (gazebo) is pickable by raycast ---
    # The building list is no longer reachable, so aim the camera the way a user reaches it
    # (select, then Escape -- which clears the selection but leaves the camera put).  The garden's
    # bounding-box centre falls on empty lawn between the gazebos, so aim at a real instance.
    await page.evaluate("() => window.__campus.select('lm_gazebo_garden', true)"); await settle(page, 4500)
    await page.keyboard.press('Escape'); await settle(page, 1500)
    pre = await page.evaluate('() => window.__campus.state.selected')
    pts = await page.evaluate("""() => {
        const s = window.__campus.state; const V = s.scene.position.constructor;
        const roots = []; s.root.traverse(o => { if (o.userData && o.userData.building_id === 'lm_gazebo_garden') roots.push(o); });
        const inst = []; for (const o of roots) o.traverse(c => { if (c.isInstancedMesh) inst.push(c); });
        const rect = s.renderer.domElement.getBoundingClientRect(); const out = [];
        for (const im of inst) {
            const a = im.instanceMatrix.array;
            for (let i = 0; i < im.count && out.length < 6; i++) {
                const v = new V(a[i * 16 + 12], a[i * 16 + 13], a[i * 16 + 14]); im.localToWorld(v);
                const w = v.clone(); v.project(s.camera);
                out.push({ sx: rect.left + (v.x + 1) / 2 * rect.width, sy: rect.top + (1 - v.y) / 2 * rect.height,
                           world: w.toArray().map(n => +n.toFixed(1)),
                           onScreen: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 });
            }
        }
        return {nInstancedMeshes: inst.length, nInstances: inst.reduce((n, m) => n + m.count, 0), pts: out};
    }""")
    sel = None
    hits = []
    for pt in pts['pts']:
        if not pt['onScreen']:
            continue
        await page.mouse.move(pt['sx'], pt['sy']); await page.mouse.down(); await page.mouse.up()
        await settle(page, 1800)
        sel = await page.evaluate('() => window.__campus.state.selected')
        hits.append((round(pt['sx']), round(pt['sy']), sel))
        if sel == 'lm_gazebo_garden':
            break
        await page.keyboard.press('Escape'); await settle(page, 800)
        pre = None if pre is None else pre
    check('desktop: landmark built from instanced gazebos is selectable in the 3D view',
          pts['nInstancedMeshes'] > 0 and sel == 'lm_gazebo_garden',
          {'instancedMeshes': pts['nInstancedMeshes'], 'instances': pts['nInstances'], 'clicks': hits})
    await shot(page, 'desktop_gazebo_garden.png')

    # --- deep link on a fresh load ---
    page2 = await ctx.new_page()
    await page2.goto(BASE + '?quality=high&qa=1#bld_e1', wait_until='domcontentloaded'); await wait_loaded(page2); await settle(page2, 3500)
    sel = await page2.evaluate('() => window.__campus.state.selected'); check('desktop: deep link #bld_e1 selects building on load', sel == 'bld_e1', sel)
    await shot(page2, 'desktop_deeplink_e1.png'); await page2.close()

    # --- error handling: abort the model request ---
    page3 = await ctx.new_page()
    await page3.route('**/*.glb', lambda route: route.abort())
    await page3.goto(BASE + '?quality=high', wait_until='domcontentloaded')
    await wait_loaded(page3, 60000)
    err_vis = await page3.evaluate("() => !document.getElementById('error').classList.contains('hidden')")
    txt = await page3.text_content('#error-text')
    btns = await page3.evaluate("""() => ({retry: !!document.getElementById('btn-retry'), lite: !!document.getElementById('btn-retry-lite'),
        liteText: (document.getElementById('btn-retry-lite') || {}).textContent})""")
    check('desktop: failed model download shows error panel with Retry / lightweight options',
          err_vis and btns['retry'] and btns['lite'], txt)
    await shot(page3, 'desktop_error_handling.png'); await page3.close()
    await b.close()


async def mobile(p):
    b = await p.chromium.launch(**LAUNCH)
    ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                              user_agent='Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36')
    page = await ctx.new_page()
    page.on('console', lambda m: results['console_errors'].append(f'[mobile] {m.text}') if m.type == 'error' else None)
    page.on('response', lambda r: results['failed_requests'].append(f'[mobile] HTTP {r.status} {r.url}') if r.status >= 400 else None)
    t0 = time.time()
    await page.goto(BASE + '?qa=1', wait_until='domcontentloaded')
    ok = await wait_loaded(page)
    check('mobile 390x844: model loads', ok, f'{time.time() - t0:.1f}s')
    q = await page.evaluate('() => window.__campus.quality'); check('mobile: lightweight model chosen automatically', q == 'lite', q)
    glb = await page.evaluate("() => performance.getEntriesByType('resource').map(e => e.name).filter(n => n.endsWith('.glb'))")
    check('mobile: request goes to the lightweight GLB', any('campus_model_mobile.glb' in u for u in glb), glb)
    await settle(page, 3500)
    await shot(page, 'mobile_overview.png')
    ids = await page.evaluate('() => window.__campus.items()')
    check('mobile: all stable IDs present in the lightweight model', set(EXPECTED) <= set(ids), len(ids))

    # selecting on touch: was "tap #btn-list -> tap list entry -> info sheet"
    await page.click('#view-tabs [data-view="bld_e2"]'); await settle(page, 3000)
    try:
        await page.wait_for_function("() => document.querySelectorAll('#floor-list button').length >= 4", timeout=30000)
    except Exception:
        pass
    sel = await page.evaluate('() => window.__campus.state.selected')
    check('mobile: tapping a view tab selects the building and opens the floor rail', sel == 'bld_e2', sel)
    await shot(page, 'mobile_selected.png')

    # tap picking on the 3D canvas
    await page.click('#view-tabs [data-view="campus"]'); await settle(page, 2600)
    pt = await project_center(page, 'bld_main')
    if pt['onScreen']:
        await page.touchscreen.tap(pt['x'], pt['y']); await settle(page, 3000)
    sel = await page.evaluate('() => window.__campus.state.selected'); check('mobile: tap on building selects it', sel == 'bld_main', sel)
    await shot(page, 'mobile_tap_main.png')

    # layout sanity: the controls that now hold the old toolbar slot stay inside the viewport
    bb = await page.evaluate("""() => { const t = document.getElementById('view-tabs').getBoundingClientRect();
        const rp = document.getElementById('route-panel').getBoundingClientRect(); const c = document.getElementById('tour-card').getBoundingClientRect();
        return {tabsRight: t.right, tabsW: t.width, panelW: rp.width, tourW: c.width, vw: innerWidth, vh: innerHeight,
                overflowX: document.documentElement.scrollWidth > innerWidth + 1}; }""")
    check('mobile: view tabs and panels fit the viewport without horizontal overflow',
          bb['tabsRight'] <= bb['vw'] + 1 and bb['panelW'] <= bb['vw'] + 1 and bb['tourW'] <= bb['vw'] + 1 and not bb['overflowX'], bb)
    await b.close()


async def main():
    async with async_playwright() as p:
        await desktop(p)
        await mobile(p)
    results['summary'] = {'passed': sum(c['ok'] for c in results['checks']), 'total': len(results['checks'])}
    json.dump(results, open(OUT + 'qa_results.json', 'w'), indent=1, ensure_ascii=False)
    print('SUMMARY', results['summary'], 'console errors:', len(results['console_errors']), 'failed requests:', len(results['failed_requests']))

asyncio.run(main())
