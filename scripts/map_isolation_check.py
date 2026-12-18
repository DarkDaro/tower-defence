#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Изоляция трёх карт «Цитадели Орды»: сейвы, темы, башни не перетекают.

Сценарий (реальные клики меню паузы, как у игрока):
  цитадель → строим башню → зима (пусто, своя тема) → строим → некрополь
  (пусто, своя тема) → строим → возвращаемся на цитадель и зиму: каждая
  карта помнит только свою башню, золото и тему; ключи td_save_<карта>
  независимы; ошибок JS нет.

Запуск: python3 scripts/map_isolation_check.py [порт]  (сервер поднимается сам).
Выход: 0 — зелёная, 1 — есть FAIL.
"""
import json
import os
import socket
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8133
URL = f"http://127.0.0.1:{PORT}/index.html"

# (ключ, имя кнопки в меню, тема на <html>, тип башни для проверки)
MAPS = [
    ("citadel", "citadel", "citadel", "archer"),
    ("winter", "winter", "winter", "cannon"),
    ("necro", "necro", "necro", "magic"),
]
CELLS = [(4, 5), (5, 5), (6, 5), (4, 6), (5, 6), (6, 6), (3, 5), (3, 6), (2, 5), (2, 6), (8, 5), (8, 6)]

STATE = r"""
() => {
  const s = window.__TD.state;
  return { map: localStorage.getItem('td_map'), theme: document.documentElement.dataset.theme,
           gold: s.gold, lives: s.lives, tw: s.tw, wave: s.wave,
           title: document.title, err: null };
}
"""

def free_port(p):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", p))
            return True
        except OSError:
            return False

def wait_server(port, timeout=8.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False

def main():
    from playwright.sync_api import sync_playwright

    if not free_port(PORT):
        print(f"Порт {PORT} занят")
        return 1
    server = subprocess.Popen(
        [sys.executable, os.path.join(ROOT, "scripts", "serve_dev.py"), str(PORT)],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    failures = []
    try:
        if not wait_server(PORT):
            print("Сервер не поднялся")
            return 1
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1366, "height": 768})
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

            def fail(msg):
                failures.append(msg)

            def st():
                return page.evaluate(STATE)

            def open_map(idx):
                page.evaluate("document.getElementById('pause-btn').click()")
                page.wait_for_timeout(200)
                with page.expect_navigation(timeout=10000):
                    page.evaluate(f"document.querySelectorAll('#map-select .map-btn')[{idx}].click()")
                page.wait_for_function("window.__TD && window.__TD.state")
                page.wait_for_timeout(250)
                return st()

            def place(kind):
                page.evaluate("window.__TD.setGold(500)")
                for col, row in CELLS:
                    if page.evaluate("([c,r,t]) => window.__TD.build(c,r,t)", [col, row, kind]) is True:
                        return [col, row, kind]
                return None

            page.goto(URL)
            page.wait_for_function("window.__TD && window.__TD.state")
            page.evaluate("""() => {
                for (const k of ['td_map', 'td_save', 'td_save_citadel', 'td_save_winter', 'td_save_necro']) localStorage.removeItem(k);
                localStorage.setItem('td_map', 'citadel');
                location.reload();
            }""")
            page.wait_for_function("window.__TD && window.__TD.state")
            page.wait_for_timeout(300)

            fresh = st()
            if fresh["map"] != "citadel" or fresh["theme"] != "citadel":
                fail(f"старт: map={fresh['map']} theme={fresh['theme']} (ждали citadel)")
            if fresh["tw"]:
                fail(f"старт: башни не пусты: {fresh['tw']}")
            print(f"старт: {fresh['map']} theme={fresh['theme']} gold={fresh['gold']} lives={fresh['lives']} tw={fresh['tw']}")

            placed = {}
            saved = {}
            for i, (key, _n, theme, kind) in enumerate(MAPS):
                if i > 0:
                    cur = open_map(i)
                    if cur["map"] != key:
                        fail(f"переключение {key}: td_map={cur['map']}")
                    if cur["theme"] != theme:
                        fail(f"{key}: тема {cur['theme']}, ждали {theme}")
                    if cur["tw"]:
                        fail(f"{key}: чужие башни перетекли: {cur['tw']}")
                    if cur["gold"] != fresh["gold"] or cur["lives"] != fresh["lives"]:
                        fail(f"{key}: старт не чистый: gold={cur['gold']} lives={cur['lives']} (ждали {fresh['gold']}/{fresh['lives']})")
                tower = place(kind)
                if not tower:
                    fail(f"{key}: не удалось построить {kind} ни в одной клетке {CELLS}")
                    continue
                placed[key] = tower
                cur = st()
                saved[key] = cur
                if cur["tw"] != [tower]:
                    fail(f"{key}: после постройки tw={cur['tw']}, ждали [{tower}]")
                print(f"{key}: построено {tower} gold={cur['gold']} theme={cur['theme']}")

            # возврат по кругу: цитадель → зима → некрополь
            for i, (key, _n, theme, _kind) in enumerate(MAPS):
                cur = open_map(i)
                if key not in placed:
                    continue
                if cur["map"] != key or cur["theme"] != theme:
                    fail(f"возврат {key}: map={cur['map']} theme={cur['theme']}")
                if cur["tw"] != [placed[key]]:
                    fail(f"возврат {key}: башни {cur['tw']}, ждали [{placed[key]}]")
                if cur["gold"] != saved[key]["gold"]:
                    fail(f"возврат {key}: золото {cur['gold']}, ждали {saved[key]['gold']}")
                print(f"возврат {key}: tw={cur['tw']} gold={cur['gold']} theme={cur['theme']}")

            # независимые ключи сейвов
            keys = page.evaluate("""() => {
                const out = {};
                for (const k of ['td_save_citadel', 'td_save_winter', 'td_save_necro']) {
                    try { const s = JSON.parse(localStorage.getItem(k)); out[k] = s ? s.towers : null; } catch (e) { out[k] = 'bad-json'; }
                }
                return { keys: out, legacy: localStorage.getItem('td_save') };
            }""")
            for key, _n, _t, _k in MAPS:
                towers = keys["keys"].get("td_save_" + key)
                if key in placed and towers != [{"col": placed[key][0], "row": placed[key][1], "type": placed[key][2], "level": 1}]:
                    fail(f"сейв td_save_{key}: башни {towers}, ждали свою {placed[key]}")
            if keys["legacy"] is not None:
                fail("легаси-ключ td_save не должен оставаться")
            if errors:
                fail(f"ошибки JS: {errors[0][:180]}")
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()

    if failures:
        print("ИЗОЛЯЦИЯ КАРТ КРАСНАЯ:")
        for f in failures:
            print("  FAIL:", f)
        return 1
    print("ИЗОЛЯЦИЯ КАРТ ЗЕЛЁНАЯ: 3 карты хранят свои башни/золото/темы раздельно, ошибок JS нет")
    return 0

if __name__ == "__main__":
    sys.exit(main())
