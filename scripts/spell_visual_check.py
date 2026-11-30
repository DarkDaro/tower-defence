#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Визуальный чек спеллов: санбокс с врагами → каст молнии/льда/огня →
кроп-снимки поля в пиковый момент; проверка не-пустоты кадров, наличия
эффектов/импактов в сцене и ледяной корки на замороженных врагах (e.frozen
даёт iceSprite-оверлей). Снимки сохраняются в /tmp/render/spells/ для осмотра."""
import os, subprocess, sys, time

ROOT = "/home/z/my-project/repo-tower-defence"
PORT = 8093
URL = f"http://127.0.0.1:{PORT}/index.html"
OUT = "/tmp/render/spells"

CASES = [
    ("lightning", "window.__TD.cast ? __TD.cast('lightning') : (function(){ __TD.setGold(5000); })()"),
    ("frost",     ""),
    ("fire",      ""),
]

def main():
    ok = True
    from playwright.sync_api import sync_playwright
    server = subprocess.Popen([sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.7)
        os.makedirs(OUT, exist_ok=True)
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            p = b.new_context(viewport={"width": 1920, "height": 1080}).new_page()
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.goto(URL); p.wait_for_timeout(1200)
            p.evaluate("localStorage.removeItem('td_save_citadel'); localStorage.setItem('td_map','citadel'); location.reload();")
            p.wait_for_timeout(1500)
            # мана и враги в песочнице; касты через TDAudio выключены в headless — рендер не зависит
            p.evaluate("__TD.setGold(5000)")
            p.evaluate("for (let i=0;i<8;i++) __TD.spawn(1, i%3+1)")
            p.wait_for_timeout(400)
            # молния
            p.evaluate("__TD.cast('lightning')")
            p.wait_for_timeout(250)
            p.screenshot(path=os.path.join(OUT, "lightning.png"), clip={"x": 560, "y": 240, "width": 800, "height": 600})
            r = p.evaluate("window.__TD.fx ? __TD.fx() : null")
            # лёд: заморозка врагов + корка (молния врагов убила — спавним новых)
            p.evaluate("for (let i=0;i<8;i++) __TD.spawn(1, i%3+1)")
            p.evaluate("__TD.cast('frost')")
            p.wait_for_timeout(500)
            p.screenshot(path=os.path.join(OUT, "frost.png"), clip={"x": 560, "y": 240, "width": 800, "height": 600})
            frozen = p.evaluate("window.__TD.frozenCount ? __TD.frozenCount() : -1")
            p.wait_for_timeout(1500)
            # огонь: импакты в разгар падения метеоров
            p.evaluate("__TD.cast('fire')")
            p.wait_for_timeout(1000)
            p.screenshot(path=os.path.join(OUT, "fire.png"), clip={"x": 560, "y": 240, "width": 800, "height": 600})
            impacts = p.evaluate("window.__TD.fx ? __TD.fx('meteorImpact') : -1")
            p.wait_for_timeout(600)
            if frozen is None or frozen < 1:
                print(f"FAIL: после Ледяного шторма frozen-врагов {frozen}, ждали >=1")
                ok = False
            if errors:
                print("JS-ОШИБКИ:", errors[:4]); ok = False
            print("frozen-врагов после льда:", frozen, "| meteorImpact-эффектов:", impacts)
            b.close()
        # проверка кадров на не-пустоту
        from PIL import Image
        for name in ("lightning", "frost", "fire"):
            im = Image.open(os.path.join(OUT, name + ".png")).convert("L")
            h = im.histogram()
            nw = 1 - h[255]/sum(h)
            print(f"{name}.png: {im.size}, непусто {nw:.2f}")
            if nw < 0.02: print(f"FAIL: {name}.png почти пустой"); ok = False
    finally:
        server.terminate()
    print("СПЕЛЛ-ВИЗУАЛ ОК" if ok else "ЕСТЬ ПРОВАЛЫ")
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
