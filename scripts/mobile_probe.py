#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Мобильный зонд (вьюпорт Realme 12 ~405x900 / 915x412, coarse pointer):
1) смена карты через меню паузы — td_map, тема, размеры канвы, pageerror;
2) зум: pinch/кнопки — состояние zoom/panX/panY, панорама до краёв карты;
3) fit: можно ли увидеть всю карту.
Зонд читает window.__TD и inline-состояние через evaluate."""
import os, subprocess, sys, time

ROOT = "/home/z/my-project/repo-tower-defence"
PORT = 8094
URL = f"http://127.0.0.1:{PORT}/index.html"
VP_PORT = {"width": 405, "height": 900}
VP_LAND = {"width": 915, "height": 412}

def probe(p, label, errs):
    print(f"--- {label} ---")
    st = p.evaluate("""(() => {
        const cb = document.querySelector('.canvas-clip');
        const cv = document.getElementById('game-canvas');
        const r = cb ? cb.getBoundingClientRect() : null;
        const cr = cv ? cv.getBoundingClientRect() : null;
        return {
            mode: document.body.classList.contains('portrait-flow') ? 'portrait-flow' : (document.body.classList.contains('immersive') ? 'immersive' : 'desktop'),
            map: localStorage.getItem('td_map'),
            theme: window.TD_THEME_NAME || (window.TD_THEME && window.TD_THEME.name) || '?',
            box: r ? [r.width|0, r.height|0] : null,
            canvasCss: cv ? [parseFloat(cv.style.width)||0, parseFloat(cv.style.height)||0] : null,
            zoom: window.__ZOOM ? window.__ZOOM() : null,
            gameStarted: !document.body.classList.contains('boot-fail'),
        };
    })()""")
    print(st)
    for e in errs[:4]: print("  ошибка:", e)
    return st

def main():
    from playwright.sync_api import sync_playwright
    server = subprocess.Popen([sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ok = True
    try:
        time.sleep(0.7)
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            ctx = b.new_context(viewport=VP_PORT, has_touch=True, is_mobile=True,
                                user_agent="Mozilla/5.0 (Linux; Android 14; RMX3999) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
            p = ctx.new_page()
            errs = []
            p.on("pageerror", lambda e: errs.append(str(e)))
            p.goto(URL); p.wait_for_timeout(1500)
            # юзер уже выбрал «играть так» при первом запуске — dismiss переживает reload
            p.evaluate("localStorage.removeItem('td_save_citadel'); localStorage.setItem('td_rotate_dismissed','1'); localStorage.setItem('td_map','citadel'); location.reload();")
            p.wait_for_timeout(1500)
            s1 = probe(p, "портрет, цитадель", errs)
            # пауза → РЕАЛЬНЫЙ тап по кнопке карты (как на телефоне, не evaluate)
            p.evaluate("document.getElementById('pause-btn').click()"); p.wait_for_timeout(300)
            p.tap("#pause-overlay .map-row .map-btn:nth-child(2)")
            p.wait_for_timeout(2000)
            s2 = probe(p, "портрет, после тапа по winter", errs)
            if s2["map"] != "winter":
                print("FAIL: смена карты не применилась"); ok = False
            if not s2["box"] or s2["box"][0] < 50 or s2["box"][1] < 50:
                print("FAIL: поле не отрисовалось после смены карты"); ok = False
            if s2["canvasCss"][0] == 0 or s2["canvasCss"][1] == 0:
                print("FAIL: css-размер канвы нулевой после смены"); ok = False
            # ландшафт: resize вуewport
            p.set_viewport_size(VP_LAND); p.wait_for_timeout(800)
            s3 = probe(p, "ландшафт (иммерсив)", errs)
            if s3["mode"] != "immersive":
                print(f"FAIL: ландшафт-режим {s3['mode']}, ждали immersive"); ok = False
            # зум-кнопки: тапы +/−, ⌂ — вся карта в окне
            zs0 = p.evaluate("__TD.zoomState()")
            for _ in range(3): p.tap("#zoom-in"); p.wait_for_timeout(120)
            zs1 = p.evaluate("__TD.zoomState()")
            p.tap("#zoom-fit"); p.wait_for_timeout(300)
            zs2 = p.evaluate("__TD.zoomState()")
            cw = p.evaluate("document.querySelector('.canvas-clip').clientWidth")
            ch = p.evaluate("document.querySelector('.canvas-clip').clientHeight")
            w = p.evaluate("parseFloat(document.getElementById('game-canvas').style.width)")
            h = p.evaluate("parseFloat(document.getElementById('game-canvas').style.height)")
            saved = p.evaluate("JSON.parse(localStorage.getItem('td_view')||'null')")
            p.tap("#zoom-fit"); p.wait_for_timeout(300)
            zs3 = p.evaluate("__TD.zoomState()")
            print(f"зум: {zs0['zoom']} → +×3 {zs1['zoom']} → fit {zs2['zoom']} | канва {w:.0f}x{h:.0f} в клипе {cw}x{ch} | td_view {saved}")
            if not (zs1["zoom"] > zs0["zoom"] + 0.5):
                print("FAIL: zoom-in не приближает"); ok = False
            if not (zs2["panZoom"] and w <= cw + 2 and h <= ch + 2):
                print("FAIL: fit не вписал карту целиком"); ok = False
            if not (saved and abs(saved["z"] - zs2["zoom"]) < 1e-6):
                print("FAIL: масштаб не сохранён в td_view"); ok = False
            # перезагрузка: масштаб восстановился
            p.evaluate("location.reload()"); p.wait_for_timeout(1500)
            zs4 = p.evaluate("__TD.zoomState()")
            print("после reload zoom:", zs4["zoom"], "| ждали", round(zs2["zoom"], 3))
            if abs(zs4["zoom"] - zs2["zoom"]) > 1e-6:
                print("FAIL: масштаб не восстановился после reload"); ok = False
            # сброс: −×6 → сильно отдалён; fit → обратно
            for _ in range(6): p.tap("#zoom-out"); p.wait_for_timeout(100)
            zs5 = p.evaluate("__TD.zoomState()")
            if not (zs5["zoom"] < zs2["zoom"]):
                print("FAIL: zoom-out не отдаляет"); ok = False
            p.evaluate("localStorage.removeItem('td_view')")
            for e in errs[:4]: print("ошибка:", e)
            if errs: ok = False
            b.close()
    finally:
        server.terminate()
    print("ЗОНД ОК" if ok else "ЗОНД: ЕСТЬ ПРОВАЛЫ")
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
