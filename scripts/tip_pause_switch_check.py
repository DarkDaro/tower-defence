#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Точный сценарий жалобы: бой на цитадели → пауза → смена карты через меню паузы
→ reload с существующим сейвом → двойные ховеры на кнопки башен.
Слушаем pageerror/console.error — ищем падение инициализации при живом сейве."""
import os, subprocess, sys, time

ROOT = "/home/z/my-project/repo-tower-defence"
PORT = 8091
URL = f"http://127.0.0.1:{PORT}/index.html"

def main():
    ok = True
    from playwright.sync_api import sync_playwright
    server = subprocess.Popen([sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
                              cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.7)
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            for target in ("winter", "necro"):
                p = b.new_context(viewport={"width": 1920, "height": 1080}).new_page()
                errors = []
                p.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
                p.on("console", lambda m: errors.append("console." + m.type + ": " + m.text) if m.type == "error" else None)
                # 1) старт на цитадели, бой до волны 3, пауза
                p.goto(URL); p.wait_for_timeout(1200)
                p.evaluate("localStorage.removeItem('td_save_citadel'); localStorage.setItem('td_map', 'citadel'); location.reload();")
                p.wait_for_timeout(1500)
                p.evaluate("__TD.setGold(2000); document.getElementById('start-wave-btn').click()")
                p.wait_for_timeout(3000)
                # 2) тултипы на цитадели ДО переключения (в бою, пауза ещё не открыта)
                pre = []
                for rep in range(2):
                    p.query_selector(".tower-btn").hover(); p.wait_for_timeout(120)
                    pre.append(p.evaluate("!!document.body.querySelector('.tower-tooltip.show')"))
                    p.mouse.move(960, 300); p.wait_for_timeout(80)
                # 3) пауза → смена карты через меню паузы → reload.
                # Кнопка карты — по индексу MAP_LIST (citadel, winter, necro)
                idx = {"winter": 1, "necro": 2}[target]
                p.evaluate("document.getElementById('pause-btn').click()")
                p.wait_for_timeout(300)
                p.evaluate(f"document.querySelectorAll('.map-btn')[{idx}].click()")
                p.wait_for_timeout(2000)
                # 4) после reload: двойные ховеры на первые 3 кнопки
                post = []
                btns = p.query_selector_all(".tower-btn")
                for btn in btns[:3]:
                    for rep in range(2):
                        btn.hover(); p.wait_for_timeout(120)
                        post.append(p.evaluate("(() => { const tt = document.body.querySelector('.tower-tooltip.show'); return tt ? tt.textContent.length : 0; })()"))
                        p.mouse.move(960, 300); p.wait_for_timeout(80)
                # 5) спеллы для сравнения
                p.query_selector("#frost-btn").hover(); p.wait_for_timeout(120)
                spell = p.evaluate("document.getElementById('spell-tip').textContent")
                p.mouse.move(960, 300); p.wait_for_timeout(80)
                cur = p.evaluate("localStorage.getItem('td_map')")
                print(f"→ {target}: до переключения {pre}, после: {post} | спелл: {len(spell)} симв | map={cur}")
                for e in errors[:6]:
                    print("  ошибка:", e)
                if len(pre) != 2 or any(not x for x in pre) or len(post) != 6 or any(not x for x in post):
                    print(f"  FAIL: тултипы башен пропадают в сценарии пауза→смена карты")
                    ok = False
                p.close()
            b.close()
    finally:
        server.terminate()
    print("СЦЕНАРИЙ ПАУЗА→СМЕНА ОК" if ok else "ЕСТЬ ПРОВАЛЫ")
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
